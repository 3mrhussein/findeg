// The run orchestrator: one Sandcastle run, driven through three ports.
//
//   Tracker    GitHub: the ready-for-agent issues and their PRs.
//   Sandboxes  Sandcastle plus the host's git: agents, sandboxes and pushes.
//   RunLog     A JSONL file: one record per decision.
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
  /** Opens a PR and returns its URL. */
  openPr(pr: { head: string; base: string; title: string; body: string }): Promise<string>;
}

/** The work one sandbox does for one issue. */
export interface Task {
  readonly issue: number;
  readonly title: string;
  readonly branch: string;
  readonly variant: string | undefined;
}

export interface Sandboxes {
  /** Asks a model which of `types` an issue's change is, showing it the title only. */
  classifyType(title: string, types: readonly string[]): Promise<string>;
  /** Fetches the base branch on the host, so new branches fork from its tip. */
  fetchBase(): Promise<void>;
  /** Creates the sandbox for `branch`, or reuses its worktree. */
  open(branch: string): Promise<IssueSandbox>;
  /** Pushes `branch` from the host to the same name on GitHub. */
  push(branch: string): Promise<void>;
}

export interface IssueSandbox {
  implement(task: Task): Promise<void>;
  /** True when the branch has commits the base branch doesn't. */
  hasWork(): Promise<boolean>;
  review(task: Task): Promise<void>;
  /** Returns the PR body the PR writer wrote. */
  writePrBody(task: Task): Promise<string>;
  close(): Promise<void>;
}

export type RunRecord =
  | { readonly kind: 'skip'; readonly issue: number; readonly reason: string }
  | {
      readonly kind: 'select';
      readonly issue: number;
      readonly branch: string;
      readonly typeFrom: TypeSource;
    }
  | {
      readonly kind: 'outcome';
      readonly issue: number;
      readonly branch: string;
      readonly outcome: Outcome;
      readonly detail: string;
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

export interface RunOptions {
  readonly mode: RunMode;
  /** Names an independent attempt with its own branch and PR, e.g. `v2`. */
  readonly variant?: string | undefined;
  readonly tracker: Tracker;
  readonly sandboxes: Sandboxes;
  readonly runLog: RunLog;
  /** Progress lines for the person watching the run. */
  readonly print?: (line: string) => void;
}

type TypeSource = 'label' | 'classifier' | 'manual';
type Outcome = 'opened-pr' | 'updated-pr' | 'no-commits' | 'failed';

interface Selected {
  readonly issue: TrackedIssue;
  readonly branch: string;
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

export const runSandcastle = async ({
  mode,
  variant,
  tracker,
  sandboxes,
  runLog,
  print = console.log,
}: RunOptions): Promise<{ exitCode: number }> => {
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

  // Pushes the branch and opens its PR, or leaves the open one: one PR per issue.
  const publish = async (issue: TrackedIssue, branch: string, body: string) => {
    await sandboxes.push(branch);
    const existing = await tracker.openPrFor(branch);
    if (existing !== undefined) return { outcome: 'updated-pr' as const, url: existing };
    // A variant's title names it, in the commit override too, so CI's title check passes.
    const suggestion = decidePrTitleSuggestion({
      head: branch,
      issueTitle: variant ? `${issue.title} (${variant})` : issue.title,
      commitSubject: undefined,
      currentTitle: undefined,
    });
    if (!suggestion.ok) throw new Error(`No PR title for ${branch}: ${suggestion.reason}`);
    const url = await tracker.openPr({
      head: branch,
      base: BASE_BRANCH,
      title: suggestion.title,
      body: `${body.trim()}\n\n${suggestion.body}`,
    });
    return { outcome: 'opened-pr' as const, url };
  };

  await sandboxes.fetchBase();

  const settled = await Promise.allSettled(
    selected.map(async ({ issue, branch }) => {
      const task: Task = {
        issue: issue.number,
        title: issue.title,
        branch,
        variant,
      };
      const sandbox = await sandboxes.open(branch);
      try {
        await sandbox.implement(task);
        if (!(await sandbox.hasWork())) return undefined;
        await sandbox.review(task);
        return await sandbox.writePrBody(task);
      } finally {
        await sandbox.close();
      }
    }),
  );

  // Publishing is sequential, in issue order, so every run writes the same way.
  for (const [i, { issue, branch }] of selected.entries()) {
    const settledIssue = settled[i];
    const record = async (outcome: Outcome, detail: string) => {
      if (outcome === 'failed') failed++;
      print(
        `  ${outcome === 'failed' ? '✗' : '✓'} #${issue.number} (${branch}): ${outcome} ${detail}`,
      );
      await runLog.append({ kind: 'outcome', issue: issue.number, branch, outcome, detail });
    };
    if (settledIssue?.status !== 'fulfilled') {
      await record('failed', String(settledIssue?.reason));
      continue;
    }
    if (settledIssue.value === undefined) {
      await record('no-commits', `nothing ahead of ${BASE_BRANCH}`);
      continue;
    }
    try {
      const published = await publish(issue, branch, settledIssue.value);
      await record(published.outcome, published.url);
    } catch (error) {
      await record('failed', `publish failed: ${String(error)}`);
    }
  }

  return { exitCode: failed > 0 ? 1 : 0 };
};
