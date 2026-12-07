// The Sandboxes port on Sandcastle and the host's git. Prompts and models live
// here, behind the port; the orchestrator only says which role runs when.

import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as sandcastle from '@ai-hero/sandcastle';
import type { LoggingOption } from '@ai-hero/sandcastle';
import { defaultImageName, docker } from '@ai-hero/sandcastle/sandboxes/docker';
import { CACHE_HOST, HARDENING_RUN_ARGS, PNPM_STORE_SANDBOX, prepareGolden } from './golden.ts';
import { fetchForRun } from './fetch.ts';
import { CI_CHECK } from './github.ts';
import { readPrBodyFile } from './pr-body-file.ts';
import type { Host } from './host.ts';
import { retryOnce } from './retry.ts';
import { DEFAULT_AGENTS, type AgentSetting, type AgentSettings } from './agents.ts';
import {
  BASE_BRANCH,
  type AgentCall,
  type CiResult,
  type GateResult,
  type IssueSandbox,
  type MergeTask,
  type MergerSandbox,
  type PhaseName,
  type PreviousWork,
  type RunLog,
  type Sandboxes,
  type SpecTask,
  type SpecTicket,
  type Task,
  type TokenUsage,
  type WrittenBody,
} from './orchestrator.ts';

// Each role's agent: its model, effort and runaway guards come from agents.ts.
// The guards apply per `claude --print` call (each iteration and each follow-up).
const agentProvider = (setting: AgentSetting) =>
  sandcastle.claudeCode(setting.model, {
    ...(setting.effort === undefined ? {} : { effort: setting.effort }),
    maxTurns: setting.maxTurns,
    maxBudgetUsd: setting.maxBudgetUsd,
  });

// The agent's stream goes to a log file per call, beside Sandcastle's own logs.
// Its text and tool calls also go to the run log, cut to this many characters.
const AGENT_LOG_DIR = resolve('.sandcastle', 'logs');
const STREAM_DETAIL_CHARS = 500;

// What one call's stream is logged as: a file for the call, and the run log's
// `agent-event` records for each text and tool call.
const agentLogging = (runLog: RunLog, phase: PhaseName, issue: number): LoggingOption => {
  mkdirSync(AGENT_LOG_DIR, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(':', '-');
  const path = join(
    AGENT_LOG_DIR,
    `${phase}-${issue}-${stamp}-${randomBytes(3).toString('hex')}.log`,
  );
  return {
    type: 'file',
    path,
    onAgentStreamEvent: (event) => {
      if (event.type === 'raw') return;
      const detail = event.type === 'text' ? event.message : `${event.name} ${event.formattedArgs}`;
      void runLog.append({
        kind: 'agent-event',
        issue,
        phase,
        iteration: event.iteration,
        event: event.type === 'text' ? 'text' : 'toolCall',
        detail: detail.slice(0, STREAM_DETAIL_CHARS),
      });
    },
  };
};

const usageOf = (use: sandcastle.IterationUsage): TokenUsage => ({
  input: use.inputTokens,
  cacheRead: use.cacheReadInputTokens,
  cacheWrite: use.cacheCreationInputTokens,
  output: use.outputTokens,
});

// What one agent call did, from its run result.
const callOf = (setting: AgentSetting, result: sandcastle.SandboxRunResult): AgentCall => ({
  model: setting.model,
  effort: setting.effort ?? 'default',
  tokens: result.iterations.map((iteration) =>
    iteration.usage === undefined ? null : usageOf(iteration.usage),
  ),
  completionSignal: result.completionSignal,
});

/** Each sandbox's CPU and memory cap, and the build tools' share of it. */
export interface SandboxResources {
  /** Docker's `--cpus`. */
  readonly cpus: number;
  /** Docker's `--memory`, a hard cap with no swap. */
  readonly memoryGiB: number;
  /** turbo tasks that run at once inside one sandbox. */
  readonly turboConcurrency: number;
}

export const DEFAULT_RESOURCES: SandboxResources = { cpus: 2, memoryGiB: 4, turboConcurrency: 2 };

// Node's heap limit for each process in a sandbox: three quarters of the cap,
// shared by the turbo tasks that run at once. The rest is left for native
// memory, the shell and the agent. Vitest runs one worker per task, so a test
// task is one main process and one worker, not one worker per host CPU (Docker's
// --cpus does not change the CPU count Node sees).
const nodeHeapMiB = ({ memoryGiB, turboConcurrency }: SandboxResources): number =>
  Math.floor((memoryGiB * 1024 * 0.75) / turboConcurrency);

// Dependencies come from the golden install (golden.ts, ADR-0021): each new
// worktree gets a clone of its Linux node_modules, so a sandbox needs neither
// the registry nor a pnpm store. Only the golden install's prepare container
// mounts the host's store.

// turbo's cache persists on the host and is shared by every sandbox, so an
// unchanged package hits the cache in a later sandbox or run. Entries are keyed
// by content hash, and every worktree is mounted at the same sandbox path.
// Trust: agents can write to it, so a gate that
// replays the cache is evidence, not proof. CI, on a clean runner, is the
// authoritative gate.
const TURBO_CACHE_HOST = join(CACHE_HOST, 'turbo-cache');
const TURBO_CACHE_SANDBOX = '/home/agent/.cache/turbo';

// The type classifier's sandbox: capped like the others, with nothing mounted.
const cappedSandbox = (resources: SandboxResources) =>
  docker({
    runArgs: HARDENING_RUN_ARGS,
    cpus: resources.cpus,
    memory: `${resources.memoryGiB}g`,
  });

// The env applies to the agent's own commands too, not only the hook and the gate:
// - pnpm_config_store_dir: the store path the golden install recorded in
//   node_modules/.modules.yaml. pnpm refuses a node_modules made with another
//   store path, and without it put a store inside the worktree (.pnpm-store/).
//   No store is mounted there: an agent's own `pnpm add` downloads into the
//   container.
// - CI: pnpm otherwise stops on a no-TTY "purge modules?" prompt.
// - TURBO_CACHE_DIR: the persistent cache above. It must be absolute: the
//   worktree's .git points at the host repo path, so turbo resolved a relative
//   cache under /Users/... and failed with an IO error.
// - TURBO_SCM_BASE: `turbo run <task> --affected` compares with the sandbox's
//   base: a ticket's spec branch, or develop.
// - TURBO_CONCURRENCY, NODE_OPTIONS, VITEST_MAX_WORKERS: checks fit the cap.
const installSandbox = (resources: SandboxResources, base: string) =>
  docker({
    runArgs: HARDENING_RUN_ARGS,
    cpus: resources.cpus,
    memory: `${resources.memoryGiB}g`,
    mounts: [{ hostPath: TURBO_CACHE_HOST, sandboxPath: TURBO_CACHE_SANDBOX }],
    env: {
      pnpm_config_store_dir: PNPM_STORE_SANDBOX,
      CI: 'true',
      TURBO_CACHE_DIR: TURBO_CACHE_SANDBOX,
      TURBO_SCM_BASE: `origin/${base}`,
      TURBO_CONCURRENCY: String(resources.turboConcurrency),
      NODE_OPTIONS: `--max-old-space-size=${nodeHeapMiB(resources)}`,
      VITEST_MAX_WORKERS: '1',
    },
  });

// The gate: type-check, lint (no fixes) and unit tests of the packages affected
// against a base, run by the harness with no model. Only failing tasks' logs are
// printed. A ticket's gate compares with its spec branch. The after-merge gate
// compares with develop, so it covers everything the spec branch changes. The
// command names the base, so the PR's Evidence shows exactly what ran.
const gateCommand = (base: string): string =>
  `TURBO_SCM_BASE=origin/${base} pnpm exec turbo run type-check lint test --affected --output-logs=errors-only`;

// The end of the gate's output is enough to see what failed, and keeps the
// follow-up prompt and the PR writer's arguments small.
const GATE_OUTPUT_TAIL_CHARS = 8000;

// The gate's output is text from the agents' own code. A follow-up prompt is
// inline, and Sandcastle reads `{{KEY}}` in it as a placeholder, failing on an
// unknown one; a backtick could close the prompt's fence. Neither may pass.
const factSafe = (text: string): string =>
  text.replaceAll('`', "'").replaceAll('{{', '{ {').replaceAll('}}', '} }');

const tail = (text: string, chars: number): string =>
  text.length > chars ? `[... ${text.length - chars} characters cut]\n${text.slice(-chars)}` : text;

const minutesAndSeconds = (ms: number): string => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

// Fills `{{KEY}}` placeholders. Replacer functions, not strings: a string
// replacement reads `$&`, `$'` and `$$` in a value as patterns.
const fillPrompt = (template: string, values: Readonly<Record<string, string>>): string =>
  Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{{${key}}}`, () => value),
    template,
  );

// The follow-ups for a failed gate, filled in here rather than by Sandcastle:
// a resumed session's prompt is inline and takes no prompt arguments.
const GATE_FIX_PROMPT = readFileSync('./.sandcastle/gate-fix-prompt.md', 'utf8');
const CI_FIX_PROMPT = readFileSync('./.sandcastle/ci-fix-prompt.md', 'utf8');
const MERGE_FIX_PROMPT = readFileSync('./.sandcastle/merge-fix-prompt.md', 'utf8');

// A continuing branch's context, as the implementer's prompt argument. The checklist
// and the commits are GitHub's and git's text, so they go through promptSafe and are
// cut to their end, which holds the latest.
const PREVIOUS_CHECKLIST_CHARS = 4000;
const previousWorkText = (previous: PreviousWork | undefined): string => {
  if (previous === undefined) {
    return 'No earlier run has worked on this branch: start it from its base.';
  }
  return [
    'An earlier run worked on this branch and was interrupted before it finished. Continue from its commits: do not start over, and do not open another branch or PR.',
    '',
    "The PR's checklist, as it stood when this run started (for a ticket, the spec PR's list of tickets):",
    '',
    previous.checklist.trim()
      ? promptSafe(tail(previous.checklist.trim(), PREVIOUS_CHECKLIST_CHARS))
      : '(no PR body yet)',
    '',
    'Its commits, newest first:',
    '',
    promptSafe(previous.commits.trim()) || '(none)',
  ].join('\n');
};

// What a follow-up is for: a ticket's work on its branch, or a spec's on its spec
// branch, once every ticket is merged. One template per check; the wording that
// differs is filled in here.
interface FollowUpScope {
  readonly spec: boolean;
  readonly issue: number;
  readonly branch: string;
}
const ticketScope = (task: Task): FollowUpScope => ({
  spec: false,
  issue: task.issue,
  branch: task.branch,
});
const specScope = (spec: SpecTask): FollowUpScope => ({
  spec: true,
  issue: spec.number,
  branch: spec.branch,
});

// The wording both fix prompts take from the scope.
const scopeArgs = ({ spec, issue, branch }: FollowUpScope): Record<string, string> => ({
  FIX_ON: spec ? `, on ${branch}` : '',
  TEST_BASE: spec
    ? '`TURBO_SCM_BASE` is already `origin/develop` here'
    : "`TURBO_SCM_BASE` is already set to this sandbox's base",
  ISSUE: String(issue),
});

const gateFixPrompt = (scope: FollowUpScope, gate: GateResult): string => {
  const { spec, issue, branch } = scope;
  return fillPrompt(GATE_FIX_PROMPT, {
    ...scopeArgs(scope),
    HEADING: spec ? 'THE SPEC GATE FAILED' : 'THE GATE FAILED',
    SITUATION: spec
      ? `Every ticket of spec #${issue} is merged into branch ${branch}. The harness then ran the gate on ${branch}, against develop, and it failed with exit code ${gate.exitCode}:`
      : `After the reviewer, the harness ran the gate on branch ${branch} for issue ${issue}, and it failed with exit code ${gate.exitCode}:`,
    GATE_COMMAND: gate.command,
    GATE_OUTPUT: factSafe(gate.output),
    CONTEXT: spec
      ? "Each ticket's gate passed on its own branch, and the after-merge gate passed after each merge. This failure comes from the whole spec together."
      : '',
    AFTER: spec
      ? 'Do not push. The harness pushes the spec branch, then runs CI and the gate again.'
      : 'The harness runs the reviewer and the gate again after you.',
  });
};

const ciFixPrompt = (scope: FollowUpScope, ci: CiResult): string => {
  const { spec, issue, branch } = scope;
  return fillPrompt(CI_FIX_PROMPT, {
    ...scopeArgs(scope),
    SITUATION: spec
      ? `Every ticket of spec #${issue} is merged into branch ${branch}, and the gate passed on it. The required check \`${CI_CHECK}\` on the pushed commit of ${branch} did not pass (conclusion: ${factSafe(ci.conclusion)}).`
      : `After the reviewer and the harness's gate passed on branch ${branch} for issue ${issue}, the required check \`${CI_CHECK}\` on the pushed commit did not pass (conclusion: ${factSafe(ci.conclusion)}).`,
    CI_URL: factSafe(ci.url ?? '(no link)'),
    CI_SUMMARY: factSafe(ci.summary) || '(no summary)',
    AFTER: spec
      ? 'Do not push. The harness pushes the spec branch, then runs CI and the gate again.'
      : 'The harness runs the reviewer, the gate and CI again after you.',
  });
};

// The PR writer's body: a gitignored file in the worktree, read by the host as data.
const PR_BODY_FILE = join('.sandcastle', 'pr-body.md');

// The PR writer's arguments for the gate's and CI's results, shared by a ticket's
// and a spec's PR body.
const prBodyArgs = (gate: GateResult, ci: CiResult): Record<string, string> => ({
  GATE_COMMAND: factSafe(gate.command),
  GATE_RESULT: `passed (exit code 0) in ${minutesAndSeconds(gate.durationMs)}`,
  GATE_OUTPUT: factSafe(gate.output) || '(no output)',
  CI_RESULT: factSafe(
    `${ci.conclusion} for the required check "${CI_CHECK}"${ci.url ? `, at ${ci.url}` : ''}`,
  ),
  PR_BODY_FILE,
});

const mergeFixPrompt = (task: MergeTask, gate: GateResult): string =>
  fillPrompt(MERGE_FIX_PROMPT, {
    TASK_ID: String(task.issue),
    TICKET_BRANCH: task.ticketBranch,
    SPEC_BRANCH: task.specBranch,
    GATE_COMMAND: gate.command,
    GATE_EXIT_CODE: String(gate.exitCode),
    GATE_OUTPUT: factSafe(gate.output),
  });

// Hooks only for worktree sandboxes. The type classifier bind-mounts the real
// checkout (no branch), so a `pnpm install` there would rewrite the host's
// node_modules with Linux binaries.
// - On the host, once the worktree exists: clone the golden install's
//   node_modules into it (`clone`, from prepareGolden). A reused worktree keeps
//   its own.
// - In the sandbox: an offline, frozen-lockfile install only confirms the
//   clone, in seconds. A branch whose lockfile differs from develop's fails
//   offline and falls back to an online install. That fallback has no shared
//   store, so a longer fetch timeout and more retries cover a slow registry.
const issueHooks = (clone: string) => ({
  host: { onWorktreeReady: [{ command: clone, timeoutMs: 300_000 }] },
  sandbox: {
    onSandboxReady: [
      {
        command:
          'pnpm install --offline --frozen-lockfile || pnpm install --frozen-lockfile --fetch-timeout 300000 --fetch-retries 5',
        timeoutMs: 1_200_000,
      },
    ],
  },
});

// Nothing is copied from the host checkout: its node_modules holds macOS
// binaries. The host onWorktreeReady hook clones the golden install instead.
const copyToWorktree: string[] = [];

// Prompt arguments are substituted before Sandcastle runs the prompt's
// !`command` blocks, so text from an issue must never carry a backtick (or a
// {{placeholder}}) into a prompt.
const promptSafe = (text: string): string => text.replace(/[`{}]/g, "'");

// The spec PR writer's tickets, one line each, as its prompt argument. Titles are
// maintainers' text, so they go through promptSafe like every prompt argument.
const ticketLines = (tickets: readonly SpecTicket[]): string =>
  tickets
    .map(
      (ticket) =>
        `- #${ticket.number} ${promptSafe(ticket.title)}: ${ticket.mergeCommit ?? 'no merge commit found here'}`,
    )
    .join('\n');

/** A worktree sandbox, as Sandcastle creates it. */
type WorktreeSandbox = Awaited<ReturnType<typeof sandcastle.createSandbox>>;

/** The path of the worktree `branch` is checked out in, from `git worktree list --porcelain`. */
const worktreeOf = (listing: string, branch: string): string | undefined => {
  for (const block of listing.split('\n\n')) {
    const lines = block.split('\n');
    if (lines.includes(`branch refs/heads/${branch}`)) {
      return lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    }
  }
  return undefined;
};

// Runs the gate in a sandbox, against `base`. A non-zero exit is a failed gate,
// which the orchestrator acts on; only a sandbox error throws.
const runGateIn = async (sandbox: WorktreeSandbox, base: string): Promise<GateResult> => {
  const command = gateCommand(base);
  const started = Date.now();
  // 2>&1: one stream in the order it was written, so the tail keeps the
  // failing tasks' logs rather than whichever stream came last.
  const { exitCode, stdout, stderr } = await sandbox.exec(`${command} 2>&1`);
  return {
    passed: exitCode === 0,
    command,
    exitCode,
    output: tail([stdout, stderr].filter(Boolean).join('\n').trim(), GATE_OUTPUT_TAIL_CHARS),
    durationMs: Date.now() - started,
  };
};

/** What the sandboxes need from the run: the resources, the agents' settings and the run log. */
export interface SandboxOptions {
  readonly resources?: SandboxResources;
  readonly agents?: AgentSettings;
  readonly runLog: RunLog;
}

export const sandcastleSandboxes = (
  host: Host,
  { resources = DEFAULT_RESOURCES, agents = DEFAULT_AGENTS, runLog }: SandboxOptions,
): Sandboxes => {
  mkdirSync(TURBO_CACHE_HOST, { recursive: true });
  const providers = {
    typeClassifier: agentProvider(agents.typeClassifier),
    implementer: agentProvider(agents.implementer),
    reviewer: agentProvider(agents.reviewer),
    merger: agentProvider(agents.merger),
    prWriter: agentProvider(agents.prWriter),
  };
  // The golden clone command, set by prepareBase before any sandbox opens.
  let clone: string | undefined;

  // True when `branch` has commits its base doesn't. Asked of git rather than of
  // this run's `commits`: a branch an earlier run advanced but never published
  // gets no new commits when its issue comes round again. A missing branch reads
  // as no commits; a changed host still stops the run.
  const isAheadOf = async (branch: string, base: string): Promise<boolean> => {
    host.assertUnchanged();
    const count = await host
      .run('git', ['rev-list', '--count', `origin/${base}..${branch}`])
      .catch(() => '0');
    return Number(count) > 0;
  };

  // Sandcastle runs git on the host to create a worktree, under a fixed 30 s
  // limit. The host's fetches run first and fail fast on a slow link (fetch.ts),
  // and a worktree setup that still times out is retried once (retry.ts).
  const createSandboxWithRetry = async (branch: string, base: string): Promise<WorktreeSandbox> => {
    if (clone === undefined) throw new Error('prepareBase must run before a sandbox opens.');
    const options = {
      branch,
      baseBranch: `origin/${base}`,
      sandbox: installSandbox(resources, base),
      hooks: issueHooks(clone),
      copyToWorktree,
    };
    return retryOnce(
      () => {
        host.assertUnchanged();
        return sandcastle.createSandbox(options);
      },
      (error) => String(error).includes('WorktreeTimeoutError'),
      () => console.log(`  worktree setup for ${branch} timed out; retrying once`),
    );
  };

  // The host's path of the worktree `branch` is checked out in: the sandbox's
  // files, as the host sees them.
  const worktreeFile = async (branch: string, file: string): Promise<string> => {
    const worktree = worktreeOf(await host.run('git', ['worktree', 'list', '--porcelain']), branch);
    if (worktree === undefined) throw new Error(`No worktree is checked out on ${branch}.`);
    return join(worktree, file);
  };

  // The PR writer's body, for a ticket's PR or a spec's: its prompt writes the body to
  // PR_BODY_FILE in the branch's worktree, and the host reads it as data. A file left
  // by an earlier run must not stand in for this one's body.
  const writePrBodyFile = async (
    sandbox: WorktreeSandbox,
    branch: string,
    issue: number,
    promptFile: string,
    promptArgs: Readonly<Record<string, string>>,
  ): Promise<WrittenBody> => {
    const file = await worktreeFile(branch, PR_BODY_FILE);
    rmSync(file, { force: true });
    const result = await sandbox.run({
      name: 'pr-writer',
      maxIterations: 1,
      agent: providers.prWriter,
      promptFile,
      promptArgs,
      logging: agentLogging(runLog, 'pr-writer', issue),
    });
    const body = readPrBodyFile(file, PR_BODY_FILE);
    if (body === undefined) throw new Error(`The PR writer wrote no ${PR_BODY_FILE}`);
    if (!body.trim()) throw new Error(`The PR writer's ${PR_BODY_FILE} is empty`);
    return { body, call: callOf(agents.prWriter, result) };
  };

  const issueSandbox = (sandbox: WorktreeSandbox, branch: string, base: string): IssueSandbox => {
    // The implementer's latest run: a failed gate or CI check resumes its session.
    let implementer: sandcastle.SandboxRunResult | undefined;
    const resumeImplementer = async (
      issue: number,
      prompt: string,
      name: string,
    ): Promise<AgentCall> => {
      if (implementer?.resume === undefined) {
        throw new Error(`The implementer's session for ${branch} cannot be resumed.`);
      }
      implementer = await implementer.resume(prompt, {
        name,
        logging: agentLogging(runLog, 'implementer', issue),
      });
      return callOf(agents.implementer, implementer);
    };
    return {
      // One iteration per call: the orchestrator pushes between iterations.
      // The completion signal is what stops Sandcastle's own loop, and it is
      // reported on the call.
      implementIteration: async (task: Task) => {
        implementer = await sandbox.run({
          name: 'implementer',
          maxIterations: 1,
          agent: providers.implementer,
          promptFile: './.sandcastle/implement-prompt.md',
          promptArgs: {
            TASK_ID: String(task.issue),
            ISSUE_TITLE: promptSafe(task.title),
            BRANCH: task.branch,
            PREVIOUS_WORK: previousWorkText(task.previous),
          },
          logging: agentLogging(runLog, 'implementer', task.issue),
        });
        return callOf(agents.implementer, implementer);
      },
      followUp: async (task: Task, gate: GateResult) =>
        resumeImplementer(
          task.issue,
          gateFixPrompt(ticketScope(task), gate),
          'implementer (gate follow-up)',
        ),
      followUpCi: async (task: Task, ci: CiResult) =>
        resumeImplementer(
          task.issue,
          ciFixPrompt(ticketScope(task), ci),
          'implementer (CI follow-up)',
        ),
      hasWork: () => isAheadOf(branch, base),
      review: async (task: Task) => {
        const result = await sandbox.run({
          name: 'reviewer',
          maxIterations: 1,
          agent: providers.reviewer,
          promptFile: './.sandcastle/review-prompt.md',
          promptArgs: { BRANCH: task.branch, BASE: `origin/${base}` },
          logging: agentLogging(runLog, 'reviewer', task.issue),
        });
        return callOf(agents.reviewer, result);
      },
      runGate: () => runGateIn(sandbox, base),
      writePrBody: (task: Task, gate: GateResult, ci: CiResult): Promise<WrittenBody> =>
        writePrBodyFile(sandbox, branch, task.issue, './.sandcastle/pr-prompt.md', {
          TASK_ID: String(task.issue),
          BRANCH: task.branch,
          BASE: `origin/${base}`,
          VARIANT_NOTE: task.variant
            ? `This is the "${task.variant}" version of #${task.issue}: an independent attempt to compare with any other open PR for the same issue. Say so at the top of the Summary.`
            : '',
          ...prBodyArgs(gate, ci),
        }),
      close: async () => {
        await sandbox.close();
      },
    };
  };

  // The merger's sandbox: on the spec branch, where each ticket branch is merged
  // in and where the spec is finished. Its session is the merger's latest run, so
  // a failed after-merge gate, spec gate or CI check resumes it. A finish with no
  // merge in this sandbox has no session yet: its first spec follow-up starts one.
  const mergerSandbox = (sandbox: WorktreeSandbox, specBranch: string): MergerSandbox => {
    let merger: sandcastle.SandboxRunResult | undefined;
    const resumeMerger = async (
      issue: number,
      prompt: string,
      name: string,
    ): Promise<AgentCall> => {
      if (merger?.resume === undefined) {
        throw new Error(`The merger's session for ${specBranch} cannot be resumed.`);
      }
      merger = await merger.resume(prompt, {
        name,
        logging: agentLogging(runLog, 'merger', issue),
      });
      return callOf(agents.merger, merger);
    };
    const followUpOrStart = async (
      issue: number,
      prompt: string,
      name: string,
    ): Promise<AgentCall> => {
      if (merger !== undefined) return resumeMerger(issue, prompt, name);
      merger = await sandbox.run({
        name,
        maxIterations: 1,
        agent: providers.merger,
        prompt,
        logging: agentLogging(runLog, 'merger', issue),
      });
      return callOf(agents.merger, merger);
    };
    return {
      merge: async (task: MergeTask, maxIterations: number) => {
        merger = await sandbox.run({
          name: 'merger',
          maxIterations,
          agent: providers.merger,
          promptFile: './.sandcastle/merge-prompt.md',
          promptArgs: {
            TASK_ID: String(task.issue),
            TICKET_BRANCH: task.ticketBranch,
            SPEC_BRANCH: task.specBranch,
            ISSUE_TITLE: promptSafe(task.title),
          },
          logging: agentLogging(runLog, 'merger', task.issue),
        });
        return callOf(agents.merger, merger);
      },
      followUp: (task: MergeTask, gate: GateResult) =>
        resumeMerger(task.issue, mergeFixPrompt(task, gate), 'merger (after-merge gate follow-up)'),
      runGate: () => runGateIn(sandbox, BASE_BRANCH),
      followUpSpec: (spec: SpecTask, gate: GateResult) =>
        followUpOrStart(
          spec.number,
          gateFixPrompt(specScope(spec), gate),
          'merger (spec gate follow-up)',
        ),
      followUpSpecCi: (spec: SpecTask, ci: CiResult) =>
        followUpOrStart(
          spec.number,
          ciFixPrompt(specScope(spec), ci),
          'merger (spec CI follow-up)',
        ),
      writeSpecPrBody: (
        spec: SpecTask,
        gate: GateResult,
        ci: CiResult,
        tickets: readonly SpecTicket[],
      ): Promise<WrittenBody> =>
        writePrBodyFile(sandbox, specBranch, spec.number, './.sandcastle/spec-pr-prompt.md', {
          SPEC: String(spec.number),
          SPEC_BRANCH: spec.branch,
          SPEC_TITLE: promptSafe(spec.title),
          BASE: BASE_BRANCH,
          TICKETS: ticketLines(tickets),
          ...prBodyArgs(gate, ci),
        }),
      close: async () => {
        await sandbox.close();
      },
    };
  };

  return {
    classifyType: async (title, types) => {
      const result = await sandcastle.run({
        sandbox: cappedSandbox(resources),
        name: 'type-classifier',
        agent: providers.typeClassifier,
        promptFile: './.sandcastle/classify-prompt.md',
        promptArgs: {
          ISSUE_TITLE: promptSafe(title),
          TYPES: types.join(', '),
        },
        output: sandcastle.Output.string({ tag: 'type' }),
      });
      return { answer: result.output, call: callOf(agents.typeClassifier, result) };
    },

    // New branches fork from the latest develop, not from the current branch,
    // and start from the golden install of that same commit. The prepare
    // container uses the sandbox image, which Sandcastle names after this checkout.
    prepareBase: async (branches) => {
      await fetchForRun(host, BASE_BRANCH, branches, console.log);
      clone = await prepareGolden(host, {
        image: defaultImageName(process.cwd()),
        ...resources,
      });
    },

    // Creates the spec branch from origin/develop and pushes it, unless origin
    // has it. Its tickets then fork from origin/<branch>, fetched here.
    ensureSpecBranch: async (branch) => {
      host.assertUnchanged();
      const listed = await host.run('git', [
        'ls-remote',
        '--heads',
        'origin',
        `refs/heads/${branch}`,
      ]);
      if (listed === '') {
        await host.run('git', [
          '-c',
          'core.hooksPath=/dev/null',
          'push',
          '--no-verify',
          'origin',
          `refs/remotes/origin/${BASE_BRANCH}:refs/heads/${branch}`,
        ]);
        console.log(`  created spec branch ${branch} from origin/${BASE_BRANCH}`);
      }
      await host.run('git', ['fetch', 'origin', branch]);
    },

    open: async (branch, base) =>
      issueSandbox(await createSandboxWithRetry(branch, base), branch, base),

    openSpec: async (branch) =>
      mergerSandbox(await createSandboxWithRetry(branch, BASE_BRANCH), branch),

    isMerged: async (branch, into) => {
      host.assertUnchanged();
      // Commits of `branch` that `into` lacks: none once the branch is merged.
      const missing = await host.run('git', ['rev-list', '--count', branch, `^${into}`]);
      return Number(missing) === 0;
    },

    commitOf: async (branch) => {
      host.assertUnchanged();
      return host.run('git', ['rev-parse', `refs/heads/${branch}`]);
    },

    mergeCommitOf: async (branch, into) => {
      host.assertUnchanged();
      // Merges on `into` above `branch`'s head: the oldest one brought the head in.
      const merges = await host.run('git', [
        'rev-list',
        '--merges',
        '--ancestry-path',
        '--reverse',
        `${branch}..${into}`,
      ]);
      const [first] = merges.split('\n').filter((line) => line.trim() !== '');
      return first?.trim();
    },

    // Read from origin itself, so a push that did not land is seen as no head.
    pushedHead: async (branch) => {
      host.assertUnchanged();
      const listed = await host.run('git', [
        'ls-remote',
        '--heads',
        'origin',
        `refs/heads/${branch}`,
      ]);
      const [sha] = listed.trim().split('\t');
      return sha ? sha : undefined;
    },

    remoteBranches: async () => {
      host.assertUnchanged();
      const listed = await host.run('git', ['ls-remote', '--heads', 'origin']);
      return listed.split('\n').flatMap((line) => {
        const ref = line.split('\t')[1] ?? '';
        return ref.startsWith('refs/heads/') ? [ref.slice('refs/heads/'.length)] : [];
      });
    },

    // Read from origin's remote-tracking refs, which prepareBase and ensureSpecBranch
    // fetched. A branch that is not there reads as no commits.
    commitsOn: async (branch, base) => {
      host.assertUnchanged();
      return host
        .run('git', ['log', '--format=%h %s', `origin/${base}..origin/${branch}`])
        .catch(() => '');
    },

    resetToOrigin: async (branch) => {
      host.assertUnchanged();
      await host.run('git', [
        'update-ref',
        `refs/heads/${branch}`,
        `refs/remotes/origin/${branch}`,
      ]);
    },

    // A ticket branch is pushed after every iteration, so it is deleted on
    // GitHub too, with hooks off as in push.
    deleteBranch: async (branch) => {
      host.assertUnchanged();
      const onOrigin = await host.run('git', [
        'ls-remote',
        '--heads',
        'origin',
        `refs/heads/${branch}`,
      ]);
      if (onOrigin.trim() !== '') {
        await host.run('git', [
          '-c',
          'core.hooksPath=/dev/null',
          'push',
          '--no-verify',
          'origin',
          '--delete',
          branch,
        ]);
      }
      const worktree = worktreeOf(
        await host.run('git', ['worktree', 'list', '--porcelain']),
        branch,
      );
      if (worktree !== undefined) {
        await host.run('git', ['worktree', 'remove', '--force', worktree]);
      }
      await host.run('git', ['branch', '-D', branch]);
    },

    // host.run checks the host's integrity before it runs this push. Hooks are
    // off: an agent must never be able to run code on the host via git.
    push: async (branch) => {
      await host.run('git', [
        '-c',
        'core.hooksPath=/dev/null',
        'push',
        '--no-verify',
        'origin',
        `${branch}:refs/heads/${branch}`,
      ]);
    },
  };
};
