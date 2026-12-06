// The run orchestrator: one Sandcastle run, driven through three ports.
//
//   Tracker    GitHub: the ready-for-agent issues and their PRs.
//   Sandboxes  Sandcastle plus the host's git: agents, the gate, sandboxes and pushes.
//   RunLog     A JSONL file: one record per decision and per gate.
//
// Agents write code; the harness runs the gate. Per issue: the implementer
// works the issue, the reviewer refines the branch, then the gate (type-check,
// lint and unit tests of the affected packages) runs as a plain command with no
// model. A failed gate goes back to the implementer's session as a follow-up,
// and the reviewer and the gate run again, within the implementer's iteration
// cap. The PR writer gets the last gate's result as facts.
//
// Before any of that, the preflight port checks the host (tokens, GitHub
// credentials, the VM, the image). A failed check stops the run with no sandbox
// started.
//
// This module decides; the ports act. It reads no files, environment or network,
// so its tests drive whole runs with in-memory fakes.

import { decidePrTitleSuggestion } from '../.github/scripts/ci-policy.mjs';
// The branch policy's types. Its branch-only `hotfix` is left out: hotfixes go to main.
import { CONVENTIONAL_COMMIT_TYPES as BRANCH_TYPES } from '../.github/scripts/policy/config.mjs';

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

/** What the tracker knows about an issue: everything the frontier rules read. */
export interface TrackedIssue {
  readonly number: number;
  readonly title: string;
  readonly labels: readonly string[];
  readonly author: IssueAuthor | null;
  /** Open issues natively linked as blocking this one. */
  readonly openBlockers: number;
  readonly subIssues: { readonly total: number; readonly completed: number };
  /** The parent spec's number, or null for an issue with no parent: a standalone issue. */
  readonly parent: number | null;
  readonly assignees: number;
  /** Pull requests that close this issue when merged. */
  readonly closingPrs: readonly ClosingPr[];
}

export interface IssueAuthor {
  readonly login: string;
  readonly isBot: boolean;
  /** GitHub's author association: OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE, ... */
  readonly association: string;
}

export interface ClosingPr {
  readonly number: number;
  readonly state: 'OPEN' | 'CLOSED' | 'MERGED';
  readonly head: string;
}

export interface Tracker {
  /** Every open issue labelled `ready-for-agent`. */
  readyIssues(): Promise<readonly TrackedIssue[]>;
  /** One issue by number, for manual mode. */
  issue(number: number): Promise<TrackedIssue | undefined>;
  /** The URL of the open PR whose head is `branch`, if there is one. */
  openPrFor(branch: string): Promise<string | undefined>;
  /** Opens a PR, as a draft when `draft` is set, and returns its URL. */
  openPr(pr: {
    head: string;
    base: string;
    title: string;
    body: string;
    draft: boolean;
  }): Promise<string>;
  /** Replaces an open PR's body and marks it ready for review. A ready PR stays ready. */
  markReady(url: string, body: string): Promise<void>;
}

/** The work one sandbox does for one issue. */
export interface Task {
  readonly issue: number;
  readonly title: string;
  readonly branch: string;
  readonly variant: string | undefined;
}

/**
 * The host's checks, run before any sandbox starts: tokens, GitHub credentials,
 * the VM and the sandbox image. Each returns one message per failed check; an
 * empty list means the run can work.
 */
export interface Preflight {
  check(): Promise<readonly string[]>;
}

export interface Sandboxes {
  /** Asks a model which of `types` an issue's change is, showing it the title only. */
  classifyType(title: string, types: readonly string[]): Promise<string>;
  /**
   * Fetches the base branch and the selected issues' branches on the host, once,
   * before any sandbox opens: new branches fork from the base's tip, and a
   * sandbox's worktree reuse finds its branch already fetched. Brings the
   * dependencies new sandboxes start with up to date with the base.
   */
  prepareBase(branches: readonly string[]): Promise<void>;
  /** Creates the sandbox for `branch`, or reuses its worktree. */
  open(branch: string): Promise<IssueSandbox>;
  /**
   * Pushes `branch` from the host to the same name on GitHub. The host runs
   * its integrity check first, and the push runs with git hooks off.
   */
  push(branch: string): Promise<void>;
}

/** What one implementer iteration reported. */
export interface IterationResult {
  /** True when the agent signalled that the issue is done. */
  readonly completed: boolean;
}

/** The gate's result: the harness runs it as a plain command, with no model. */
export interface GateResult {
  readonly passed: boolean;
  /** The command, as the PR's Evidence quotes it. */
  readonly command: string;
  readonly exitCode: number;
  /** The end of the command's output: enough to see what failed. */
  readonly output: string;
  readonly durationMs: number;
}

export interface IssueSandbox {
  /**
   * Runs one implementer iteration. The orchestrator runs them one at a time,
   * so it can push the commits each one made before the next starts.
   */
  implementIteration(task: Task): Promise<IterationResult>;
  /** Resumes the implementer's last session for one iteration, with the failed gate. */
  followUp(task: Task, gate: GateResult): Promise<void>;
  /** True when the branch has commits the base branch doesn't. */
  hasWork(): Promise<boolean>;
  review(task: Task): Promise<void>;
  /** Runs the gate inside the sandbox. A failed gate is a result, not an error. */
  runGate(): Promise<GateResult>;
  /** Returns the PR body the PR writer wrote from the branch and the gate's result. */
  writePrBody(task: Task, gate: GateResult): Promise<string>;
  close(): Promise<void>;
}

export type RunRecord =
  | { readonly kind: 'preflight'; readonly problems: readonly string[] }
  | { readonly kind: 'skip'; readonly issue: number; readonly reason: string }
  | {
      readonly kind: 'select';
      readonly issue: number;
      readonly branch: string;
      readonly typeFrom: TypeSource;
    }
  | {
      readonly kind: 'gate';
      readonly issue: number;
      readonly branch: string;
      /** 1 for the first gate of the issue in this run, then 2, 3, ... */
      readonly pass: number;
      readonly passed: boolean;
      readonly command: string;
      readonly exitCode: number;
      readonly durationMs: number;
      /** Implementer iterations used so far in this run, against the cap. */
      readonly implementerIterations: number;
    }
  | {
      readonly kind: 'outcome';
      readonly issue: number;
      readonly branch: string;
      readonly outcome: Outcome;
      readonly detail: string;
      /** For a published PR: whether its last gate passed. */
      readonly gatePassed?: boolean;
    };

export interface RunLog {
  append(record: RunRecord): void | Promise<void>;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** The frontier picks the work, or the maintainer names it (manual mode). */
export type RunMode =
  | { readonly kind: 'frontier' }
  | { readonly kind: 'manual'; readonly issues: readonly number[]; readonly type: string };

/** Runaway and resource limits of a run. */
export interface RunLimits {
  /** Implementer iterations per issue per run, gate follow-ups included. */
  readonly implementerIterations: number;
  /** Issue sandboxes that run at once. */
  readonly parallelSandboxes: number;
}

export const DEFAULT_LIMITS: RunLimits = { implementerIterations: 5, parallelSandboxes: 2 };

export interface RunOptions {
  readonly mode: RunMode;
  /** Names an independent attempt with its own branch and PR, e.g. `v2`. */
  readonly variant?: string | undefined;
  readonly tracker: Tracker;
  readonly sandboxes: Sandboxes;
  readonly preflight: Preflight;
  readonly runLog: RunLog;
  /** Defaults to DEFAULT_LIMITS. */
  readonly limits?: Partial<RunLimits> | undefined;
  /** Progress lines for the person watching the run. */
  readonly print?: (line: string) => void;
}

type TypeSource = 'label' | 'classifier' | 'manual';
type Outcome = 'opened-pr' | 'updated-pr' | 'pushed' | 'no-commits' | 'failed';

interface Selected {
  readonly issue: TrackedIssue;
  readonly branch: string;
}

/**
 * What an issue's sandbox produced: the last gate's result, and for a standalone
 * issue the PR body. `prOpened` is set when this run opened the issue's draft PR.
 */
interface Worked {
  readonly gate: GateResult;
  readonly body: string | undefined;
  readonly prOpened: boolean;
}

interface Published {
  readonly outcome: Outcome;
  readonly detail: string;
}

/** Every Sandcastle PR targets, and every branch forks from, this branch. */
export const BASE_BRANCH = 'develop';

const TYPE_LABEL = /^type:(.+)$/;

const isBranchType = (type: string | undefined): boolean =>
  type !== undefined && BRANCH_TYPES.includes(type);

type TypeChoice =
  | { readonly ok: true; readonly type: string; readonly from: TypeSource }
  | { readonly ok: false; readonly reason: string; readonly error: boolean };

/**
 * A `type:<type>` label with one of the branch policy's types wins; two that
 * disagree skip the issue. Otherwise a model classifies the title alone, and an
 * answer that is not a type skips the issue.
 */
const chooseType = async (issue: TrackedIssue, sandboxes: Sandboxes): Promise<TypeChoice> => {
  const labelled = [
    ...new Set(
      issue.labels.flatMap((label) => {
        const type = TYPE_LABEL.exec(label)?.[1];
        return type !== undefined && isBranchType(type) ? [type] : [];
      }),
    ),
  ];
  if (labelled.length > 1) {
    return {
      ok: false,
      reason: `more than one type label: ${labelled.map((type) => `type:${type}`).join(', ')}`,
      error: false,
    };
  }
  if (labelled[0] !== undefined) return { ok: true, type: labelled[0], from: 'label' };
  let answer: string;
  try {
    answer = (await sandboxes.classifyType(issue.title, BRANCH_TYPES)).trim();
  } catch (error) {
    return { ok: false, reason: `the type classifier failed: ${String(error)}`, error: true };
  }
  if (isBranchType(answer)) return { ok: true, type: answer, from: 'classifier' };
  return {
    ok: false,
    reason: `the type classifier answered "${answer.slice(0, 40)}", not a branch type`,
    error: false,
  };
};

// Security: this repo is public, so anyone can open an issue. Only issues these
// authors opened are worked, in the frontier and in manual mode. The prompts
// apply the same rule to the text they show an agent.
const TRUSTED_ASSOCIATIONS = ['OWNER', 'MEMBER', 'COLLABORATOR'];
const TRUSTED_BOTS = ['findeg-claude', 'findeg-codex'];
const UNTRUSTED_AUTHOR = "not opened by a maintainer or one of the repo's bots";

const isTrusted = (author: IssueAuthor | null): boolean =>
  author !== null &&
  (TRUSTED_ASSOCIATIONS.includes(author.association) ||
    (author.isBot && TRUSTED_BOTS.includes(author.login)));

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Why an issue is not on the frontier, or undefined when it is. */
const frontierSkipReason = (issue: TrackedIssue): string | undefined => {
  if (!isTrusted(issue.author)) return UNTRUSTED_AUTHOR;
  if (issue.openBlockers > 0) return `blocked by ${plural(issue.openBlockers, 'open issue')}`;
  const { total, completed } = issue.subIssues;
  if (completed < total) {
    return `${total - completed} of ${plural(total, 'sub-issue')} ${total - completed === 1 ? 'is' : 'are'} not completed`;
  }
  if (issue.assignees > 0) return 'assigned';
  // Its own Sandcastle PR counts too, for now: resuming one is a later change.
  const openPr = issue.closingPrs.find((pr) => pr.state === 'OPEN');
  if (openPr) return `open PR #${openPr.number} closes it`;
  return undefined;
};

const resolveLimits = (overrides: Partial<RunLimits> = {}): RunLimits => {
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error(`The ${name} limit must be a positive integer, not ${String(value)}.`);
    }
  }
  return limits;
};

/**
 * Runs `work` on every item, at most `limit` at a time, and settles each like
 * Promise.allSettled, in the items' order.
 */
const settleEach = async <T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> => {
  const settled: PromiseSettledResult<R>[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      try {
        settled[index] = { status: 'fulfilled', value: await work(items[index] as T) };
      } catch (reason) {
        settled[index] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return settled;
};

export const runSandcastle = async ({
  mode,
  variant,
  tracker,
  sandboxes,
  preflight,
  runLog,
  limits: limitOverrides,
  print = console.log,
}: RunOptions): Promise<{ exitCode: number }> => {
  const limits = resolveLimits(limitOverrides);
  // Before the tracker is read or any sandbox opens: a run that cannot work
  // stops here, with every failed check printed.
  const problems = await preflight.check();
  if (problems.length > 0) {
    for (const problem of problems) print(`  preflight: ${problem}`);
    print('Preflight failed. No sandbox was started.');
    await runLog.append({ kind: 'preflight', problems });
    return { exitCode: 1 };
  }
  const selected: Selected[] = [];
  let failed = 0;
  const skip = async (issue: number, reason: string) => {
    print(`  skip #${issue}: ${reason}`);
    await runLog.append({ kind: 'skip', issue, reason });
  };
  const select = async (issue: TrackedIssue, type: string, typeFrom: TypeSource) => {
    const branch = `${type}/${issue.number}-sandcastle${variant ? `-${variant}` : ''}`;
    print(`  run  #${issue.number}: ${issue.title} → ${branch} (type from ${typeFrom})`);
    await runLog.append({ kind: 'select', issue: issue.number, branch, typeFrom });
    selected.push({ issue, branch });
  };

  if (mode.kind === 'manual') {
    if (!isBranchType(mode.type)) {
      throw new Error(`The type must be one of ${BRANCH_TYPES.join(', ')}, not "${mode.type}".`);
    }
    // The maintainer chose these issues, so only the author check applies.
    for (const number of mode.issues) {
      const issue = await tracker.issue(number);
      if (issue === undefined) await skip(number, 'no such issue');
      else if (!isTrusted(issue.author)) await skip(number, UNTRUSTED_AUTHOR);
      else await select(issue, mode.type, 'manual');
    }
  } else {
    const candidates = [...(await tracker.readyIssues())].sort((a, b) => a.number - b.number);
    for (const issue of candidates) {
      const reason = frontierSkipReason(issue);
      if (reason !== undefined) {
        await skip(issue.number, reason);
        continue;
      }
      const type = await chooseType(issue, sandboxes);
      if (type.ok) {
        await select(issue, type.type, type.from);
      } else {
        if (type.error) failed++;
        await skip(issue.number, type.reason);
      }
    }
  }

  if (selected.length === 0) {
    print('No issues to work on. Exiting.');
    return { exitCode: failed > 0 ? 1 : 0 };
  }

  // The PR's title and commit override, from the shared PR-title policy. The
  // body given is kept; the policy's override block follows it.
  const prTitleAndBody = (issue: TrackedIssue, branch: string, body: string) => {
    // A variant's title names it, in the commit override too, so CI's title check passes.
    const suggestion = decidePrTitleSuggestion({
      head: branch,
      issueTitle: variant ? `${issue.title} (${variant})` : issue.title,
      commitSubject: undefined,
      currentTitle: undefined,
    });
    if (!suggestion.ok) throw new Error(`No PR title for ${branch}: ${suggestion.reason}`);
    return { title: suggestion.title, body: `${body.trim()}\n\n${suggestion.body}` };
  };

  // Implement, then review and gate until the gate passes or the implementer's
  // iterations run out. Undefined when the branch has no commits. Every
  // implementer iteration, and every gate follow-up, is pushed as it ends.
  const work = async ({ issue, branch }: Selected): Promise<Worked | undefined> => {
    const task: Task = { issue: issue.number, title: issue.title, branch, variant };
    const cap = limits.implementerIterations;
    const standalone = issue.parent === null;
    const sandbox = await sandboxes.open(branch);
    let prOpened = false;
    // The commits so far go to GitHub. A standalone issue's first push also
    // opens its draft PR, unless one is open already: one PR per issue.
    const pushProgress = async () => {
      if (!(await sandbox.hasWork())) return;
      await sandboxes.push(branch);
      if (standalone && (await tracker.openPrFor(branch)) === undefined) {
        const { title, body } = prTitleAndBody(issue, branch, `Closes #${issue.number}`);
        await tracker.openPr({ head: branch, base: BASE_BRANCH, title, body, draft: true });
        prOpened = true;
      }
    };
    try {
      let iterations = 0;
      let completed = false;
      while (!completed && iterations < cap) {
        completed = (await sandbox.implementIteration(task)).completed;
        iterations++;
        await pushProgress();
      }
      if (!(await sandbox.hasWork())) return undefined;
      for (let pass = 1; ; pass++) {
        await sandbox.review(task);
        const gate = await sandbox.runGate();
        const { command, exitCode, durationMs, passed } = gate;
        print(
          `  gate #${issue.number} pass ${pass}: ${passed ? 'passed' : `failed (exit ${exitCode})`}, ${iterations}/${cap} implementer iterations`,
        );
        await runLog.append({
          kind: 'gate',
          issue: issue.number,
          branch,
          pass,
          passed,
          command,
          exitCode,
          durationMs,
          implementerIterations: iterations,
        });
        if (passed || iterations >= cap) {
          // Only a standalone issue has a PR, so only it gets a PR body.
          const body = standalone ? await sandbox.writePrBody(task, gate) : undefined;
          return { gate, body, prOpened };
        }
        await sandbox.followUp(task, gate);
        iterations++;
        await pushProgress();
      }
    } finally {
      await sandbox.close();
    }
  };

  // Pushes what is left, then: a spec ticket gets no PR of its own, and a
  // standalone issue's draft PR (opened on its first push) is marked ready with
  // the PR writer's body, or opened ready if it is gone.
  const publish = async (
    issue: TrackedIssue,
    branch: string,
    worked: Worked,
  ): Promise<Published> => {
    await sandboxes.push(branch);
    if (worked.body === undefined) return { outcome: 'pushed', detail: branch };
    const { title, body } = prTitleAndBody(issue, branch, worked.body);
    const url = await tracker.openPrFor(branch);
    if (url === undefined) {
      const opened = await tracker.openPr({
        head: branch,
        base: BASE_BRANCH,
        title,
        body,
        draft: false,
      });
      return { outcome: 'opened-pr', detail: opened };
    }
    await tracker.markReady(url, body);
    return { outcome: worked.prOpened ? 'opened-pr' : 'updated-pr', detail: url };
  };

  await sandboxes.prepareBase(selected.map((choice) => choice.branch));

  const settled = await settleEach(selected, limits.parallelSandboxes, work);

  // Publishing is sequential, in issue order, so every run writes the same way.
  for (const [i, { issue, branch }] of selected.entries()) {
    const settledIssue = settled[i];
    // A PR whose gate still fails is published, so the work is visible, but the
    // run fails.
    const record = async (outcome: Outcome, detail: string, gatePassed?: boolean) => {
      const ok = outcome !== 'failed' && gatePassed !== false;
      if (!ok) failed++;
      print(
        `  ${ok ? '✓' : '✗'} #${issue.number} (${branch}): ${outcome} ${detail}${gatePassed === false ? ' (gate failed)' : ''}`,
      );
      await runLog.append({
        kind: 'outcome',
        issue: issue.number,
        branch,
        outcome,
        detail,
        ...(gatePassed === undefined ? {} : { gatePassed }),
      });
    };
    if (settledIssue?.status !== 'fulfilled') {
      await record('failed', String(settledIssue?.reason));
      continue;
    }
    if (settledIssue.value === undefined) {
      await record('no-commits', `nothing ahead of ${BASE_BRANCH}`);
      continue;
    }
    const worked = settledIssue.value;
    try {
      const published = await publish(issue, branch, worked);
      await record(published.outcome, published.detail, worked.gate.passed);
    } catch (error) {
      await record('failed', `publish failed: ${String(error)}`);
    }
  }

  return { exitCode: failed > 0 ? 1 : 0 };
};
