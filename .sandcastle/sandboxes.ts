// The Sandboxes port on Sandcastle and the host's git. Prompts and models live
// here, behind the port; the orchestrator only says which role runs when.

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as sandcastle from '@ai-hero/sandcastle';
import { defaultImageName, docker } from '@ai-hero/sandcastle/sandboxes/docker';
import { PNPM_STORE_SANDBOX, prepareGolden } from './golden.ts';
import type { Host } from './host.ts';
import {
  BASE_BRANCH,
  type GateResult,
  type IssueSandbox,
  type Sandboxes,
  type Task,
} from './orchestrator.ts';

// Every agent call is capped in turns and in estimated spend: runaway guards,
// not accounting. Both apply per `claude --print` call (each iteration and each
// follow-up). The spend is Claude Code's list-price estimate, whose behaviour
// under a subscription login is unverified.
interface AgentLimits {
  readonly maxTurns: number;
  readonly maxBudgetUsd: number;
}

const agent = (
  model: string,
  limits: AgentLimits,
  options: Omit<sandcastle.ClaudeCodeOptions, keyof AgentLimits> = {},
) => sandcastle.claudeCode(model, { ...options, ...limits });

// Default agent for each role. Change models, effort and limits here, not at
// the call sites below.
const AGENTS = {
  // Sees one issue title and answers one word: the cheapest model will do.
  // One turn: it needs no tool.
  typeClassifier: agent('claude-haiku-5-5', { maxTurns: 1, maxBudgetUsd: 0.05 }),
  // Implementers run many iterations; a fast, cheap model keeps cost down.
  implementer: agent('claude-haiku-5-5', { maxTurns: 150, maxBudgetUsd: 5 }),
  // Reviewers read one diff each and are the quality gate for Haiku's work.
  reviewer: agent('claude-sonnet-5-5', { maxTurns: 80, maxBudgetUsd: 5 }, { effort: 'high' }),
  // The PR writer summarises one reviewed branch and the gate's result. It
  // runs no checks, so it needs few turns.
  prWriter: agent('claude-sonnet-5-5', { maxTurns: 30, maxBudgetUsd: 1 }),
};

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
const TURBO_CACHE_HOST = join(homedir(), '.cache', 'sandcastle', 'turbo-cache');
const TURBO_CACHE_SANDBOX = '/home/agent/.cache/turbo';

// Sandcastle 0.19 runArgs. --init: an init process is PID 1, so the image's
// `sleep infinity` receives signals and the container stops at once instead
// of after Docker's 10 s grace period. no-new-privileges: no process can gain
// privileges (setuid, file capabilities).
const HARDENING_RUN_ARGS = ['--init', '--security-opt', 'no-new-privileges'];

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
// - TURBO_SCM_BASE: `turbo run <task> --affected` compares with develop.
// - TURBO_CONCURRENCY, NODE_OPTIONS, VITEST_MAX_WORKERS: checks fit the cap.
const installSandbox = (resources: SandboxResources) =>
  docker({
    runArgs: HARDENING_RUN_ARGS,
    cpus: resources.cpus,
    memory: `${resources.memoryGiB}g`,
    mounts: [{ hostPath: TURBO_CACHE_HOST, sandboxPath: TURBO_CACHE_SANDBOX }],
    env: {
      pnpm_config_store_dir: PNPM_STORE_SANDBOX,
      CI: 'true',
      TURBO_CACHE_DIR: TURBO_CACHE_SANDBOX,
      TURBO_SCM_BASE: `origin/${BASE_BRANCH}`,
      TURBO_CONCURRENCY: String(resources.turboConcurrency),
      NODE_OPTIONS: `--max-old-space-size=${nodeHeapMiB(resources)}`,
      VITEST_MAX_WORKERS: '1',
    },
  });

// The gate: type-check, lint (no fixes) and unit tests of the packages affected
// against develop, run by the harness with no model. Only failing tasks' logs
// are printed. The env above already sets TURBO_SCM_BASE; the command names it
// so the PR's Evidence shows exactly what ran.
const GATE_COMMAND = `TURBO_SCM_BASE=origin/${BASE_BRANCH} pnpm exec turbo run type-check lint test --affected --output-logs=errors-only`;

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

// The follow-up for a failed gate, filled in here rather than by Sandcastle:
// a resumed session's prompt is inline and takes no prompt arguments.
const GATE_FIX_PROMPT = readFileSync('./.sandcastle/gate-fix-prompt.md', 'utf8');

// Replacer functions, not strings: a string replacement reads `$&`, `$'` and
// `$$` in the gate's output as patterns.
const gateFixPrompt = (task: Task, gate: GateResult): string =>
  GATE_FIX_PROMPT.replaceAll('{{TASK_ID}}', () => String(task.issue))
    .replaceAll('{{BRANCH}}', () => task.branch)
    .replaceAll('{{GATE_COMMAND}}', () => gate.command)
    .replaceAll('{{GATE_EXIT_CODE}}', () => String(gate.exitCode))
    .replaceAll('{{GATE_OUTPUT}}', () => factSafe(gate.output));

// Hooks only for worktree sandboxes. The type classifier bind-mounts the real
// checkout (no branch), so a `pnpm install` there would rewrite the host's
// node_modules with Linux binaries.
// - On the host, once the worktree exists: clone the golden install's
//   node_modules into it (`clone`, from prepareGolden). A reused worktree keeps
//   its own.
// - In the sandbox: an offline, frozen-lockfile install only confirms the
//   clone, in seconds. A branch whose lockfile differs from develop's fails
//   offline and falls back to an online install.
const issueHooks = (clone: string) => ({
  host: { onWorktreeReady: [{ command: clone, timeoutMs: 300_000 }] },
  sandbox: {
    onSandboxReady: [
      {
        command: `pnpm install --offline --frozen-lockfile || pnpm install --frozen-lockfile`,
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

export const sandcastleSandboxes = (
  host: Host,
  resources: SandboxResources = DEFAULT_RESOURCES,
): Sandboxes => {
  mkdirSync(TURBO_CACHE_HOST, { recursive: true });
  // The golden clone command, set by prepareBase before any sandbox opens.
  let clone: string | undefined;

  // True when `branch` has commits origin/develop doesn't. Asked of git rather
  // than of this run's `commits`: a branch an earlier run advanced but never
  // published gets no new commits when its issue comes round again.
  // A missing branch reads as no commits; a changed host still stops the run.
  const isAheadOfBase = async (branch: string): Promise<boolean> => {
    host.assertUnchanged();
    const count = await host
      .run('git', ['rev-list', '--count', `origin/${BASE_BRANCH}..${branch}`])
      .catch(() => '0');
    return Number(count) > 0;
  };

  // Sandcastle reuses an existing worktree for the branch and first runs
  // `git fetch origin <branch>` inside a fixed 30 s limit; on a slow link that
  // timed out (WorktreeTimeoutError). A worktree with no commits ahead of base
  // and no uncommitted changes holds no work, so remove it (and its branch) and
  // let Sandcastle fork a fresh one from origin/develop without a fetch.
  const dropEmptyWorktree = async (branch: string): Promise<void> => {
    const path = join('.sandcastle', 'worktrees', branch.replaceAll('/', '-'));
    if (!existsSync(path) || (await isAheadOfBase(branch))) return;
    if ((await host.run('git', ['-C', path, 'status', '--porcelain'])) !== '') return;
    await host.run('git', ['worktree', 'remove', '--force', path]);
    await host.run('git', ['branch', '-D', branch]);
    console.log(`  removed empty worktree for ${branch}`);
  };

  // Worktree setup can still hit the 30 s limit on a slow link; try once more.
  // Sandcastle runs git on the host here, so the host is checked first.
  const createSandboxWithRetry = async (branch: string) => {
    if (clone === undefined) throw new Error('prepareBase must run before a sandbox opens.');
    const options = {
      branch,
      baseBranch: `origin/${BASE_BRANCH}`,
      sandbox: installSandbox(resources),
      hooks: issueHooks(clone),
      copyToWorktree,
    };
    host.assertUnchanged();
    try {
      return await sandcastle.createSandbox(options);
    } catch (error) {
      if (!String(error).includes('WorktreeTimeoutError')) throw error;
      console.log(`  worktree setup for ${branch} timed out; retrying once`);
      host.assertUnchanged();
      return sandcastle.createSandbox(options);
    }
  };

  const issueSandbox = (
    sandbox: Awaited<ReturnType<typeof sandcastle.createSandbox>>,
    branch: string,
  ): IssueSandbox => {
    // The implementer's latest run: a failed gate resumes its session.
    let implementer: sandcastle.SandboxRunResult | undefined;
    return {
      implement: async (task: Task, maxIterations: number) => {
        implementer = await sandbox.run({
          name: 'implementer',
          maxIterations,
          agent: AGENTS.implementer,
          promptFile: './.sandcastle/implement-prompt.md',
          promptArgs: {
            TASK_ID: String(task.issue),
            ISSUE_TITLE: promptSafe(task.title),
            BRANCH: task.branch,
          },
        });
        return { iterations: implementer.iterations.length };
      },
      followUp: async (task: Task, gate: GateResult) => {
        if (implementer?.resume === undefined) {
          throw new Error(`The implementer's session for ${branch} cannot be resumed.`);
        }
        implementer = await implementer.resume(gateFixPrompt(task, gate), {
          name: 'implementer (gate follow-up)',
        });
        return { iterations: implementer.iterations.length };
      },
      hasWork: () => isAheadOfBase(branch),
      review: async (task: Task) => {
        await sandbox.run({
          name: 'reviewer',
          maxIterations: 1,
          agent: AGENTS.reviewer,
          promptFile: './.sandcastle/review-prompt.md',
          promptArgs: { BRANCH: task.branch, BASE: `origin/${BASE_BRANCH}` },
        });
      },
      // A plain command in the sandbox, with no model. A non-zero exit is a
      // failed gate, which the orchestrator feeds back; only a sandbox error throws.
      runGate: async () => {
        const started = Date.now();
        // 2>&1: one stream in the order it was written, so the tail keeps the
        // failing tasks' logs rather than whichever stream came last.
        const { exitCode, stdout, stderr } = await sandbox.exec(`${GATE_COMMAND} 2>&1`);
        return {
          passed: exitCode === 0,
          command: GATE_COMMAND,
          exitCode,
          output: tail([stdout, stderr].filter(Boolean).join('\n').trim(), GATE_OUTPUT_TAIL_CHARS),
          durationMs: Date.now() - started,
        };
      },
      writePrBody: async (task: Task, gate: GateResult) => {
        const pr = await sandbox.run({
          name: 'pr-writer',
          maxIterations: 1,
          agent: AGENTS.prWriter,
          promptFile: './.sandcastle/pr-prompt.md',
          promptArgs: {
            TASK_ID: String(task.issue),
            BRANCH: task.branch,
            BASE: `origin/${BASE_BRANCH}`,
            VARIANT_NOTE: task.variant
              ? `This is the "${task.variant}" version of #${task.issue}: an independent attempt to compare with any other open PR for the same issue. Say so at the top of the Summary.`
              : '',
            GATE_COMMAND: factSafe(gate.command),
            GATE_RESULT: gate.passed
              ? `passed (exit code 0) in ${minutesAndSeconds(gate.durationMs)}`
              : `FAILED (exit code ${gate.exitCode}) in ${minutesAndSeconds(gate.durationMs)}, and the implementer reached its iteration cap`,
            GATE_OUTPUT: factSafe(gate.output) || '(no output)',
          },
        });
        // sandbox.run() has no structured output, so read the last <pr-body>
        // block from the agent's output.
        const body = [...pr.stdout.matchAll(/<pr-body>([\s\S]*?)<\/pr-body>/g)].at(-1)?.[1];
        if (!body?.trim()) throw new Error('PR writer emitted no <pr-body> block');
        return body;
      },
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
        agent: AGENTS.typeClassifier,
        promptFile: './.sandcastle/classify-prompt.md',
        promptArgs: {
          ISSUE_TITLE: promptSafe(title),
          TYPES: types.join(', '),
        },
        output: sandcastle.Output.string({ tag: 'type' }),
      });
      return result.output;
    },

    // New branches fork from the latest develop, not from the current branch,
    // and start from the golden install of that same commit. The prepare
    // container uses the sandbox image, which Sandcastle names after this checkout.
    prepareBase: async () => {
      await host.run('git', ['fetch', 'origin', BASE_BRANCH]);
      clone = await prepareGolden(host, {
        image: defaultImageName(process.cwd()),
        cpus: resources.cpus,
        memoryGiB: resources.memoryGiB,
      });
    },

    open: async (branch) => {
      await dropEmptyWorktree(branch);
      return issueSandbox(await createSandboxWithRetry(branch), branch);
    },

    // Hooks are off: an agent must never be able to run code on the host via git.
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
