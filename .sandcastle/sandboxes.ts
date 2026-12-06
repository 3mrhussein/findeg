// The Sandboxes port on Sandcastle and the host's git. Prompts and models live
// here, behind the port; the orchestrator only says which role runs when.

import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as sandcastle from '@ai-hero/sandcastle';
import { docker } from '@ai-hero/sandcastle/sandboxes/docker';
import type { Host } from './host.ts';
import { BASE_BRANCH, type IssueSandbox, type Sandboxes, type Task } from './orchestrator.ts';

// Default agent for each role. Change models and effort here, not at the call
// sites below.
const AGENTS = {
  // Sees one issue title and answers one word: the cheapest model will do.
  // One turn: it needs no tool.
  typeClassifier: sandcastle.claudeCode('claude-haiku-5-5', { maxTurns: 1 }),
  // Implementers run many iterations; a fast, cheap model keeps cost down.
  implementer: sandcastle.claudeCode('claude-haiku-5-5'),
  // Reviewers read one diff each and are the quality gate for Haiku's work.
  reviewer: sandcastle.claudeCode('claude-sonnet-5-5', { effort: 'high' }),
  // The PR writer summarises one reviewed branch for a human reviewer.
  prWriter: sandcastle.claudeCode('claude-sonnet-5-5'),
};

// Every install sandbox shares one pnpm store on the host (PNPM_STORE_HOST),
// so packages download once and later installs reuse them. Without it, each
// sandbox downloaded ~1,200 packages from scratch, and parallel sandboxes
// timed out on the registry (pnpm error 23, "aborted due to timeout"). pnpm's
// store is safe for concurrent installs. Lower network concurrency, a longer
// fetch timeout and more retries cover the first, cold run.
const PNPM_STORE_HOST = join(homedir(), '.cache', 'sandcastle', 'pnpm-store');
const PNPM_STORE_SANDBOX = '/home/agent/.pnpm-store';

// Sandcastle 0.19 runArgs. --init: an init process is PID 1, so the image's
// `sleep infinity` receives signals and the container stops at once instead
// of after Docker's 10 s grace period. no-new-privileges: no process can gain
// privileges (setuid, file capabilities).
const HARDENING_RUN_ARGS = ['--init', '--security-opt', 'no-new-privileges'];

// The env applies to the agent's own commands too, not only the hook:
// - pnpm_config_store_dir: an agent's own `pnpm install` uses the shared store.
//   Without it pnpm put a store inside the worktree (.pnpm-store/).
// - CI: pnpm otherwise stops on a no-TTY "purge modules?" prompt.
// - TURBO_CACHE_DIR: the worktree's .git points at the host repo path, so turbo
//   resolved its cache under /Users/... and failed with an IO error.
const installSandbox = () =>
  docker({
    runArgs: HARDENING_RUN_ARGS,
    mounts: [{ hostPath: PNPM_STORE_HOST, sandboxPath: PNPM_STORE_SANDBOX }],
    env: {
      pnpm_config_store_dir: PNPM_STORE_SANDBOX,
      CI: 'true',
      TURBO_CACHE_DIR: '/tmp/turbo-cache',
    },
  });

// Install hooks only for worktree sandboxes. The type classifier bind-mounts
// the real checkout (no branch), so a `pnpm install` there would rewrite the
// host's node_modules with Linux binaries.
const installHooks = {
  sandbox: {
    onSandboxReady: [
      {
        command: [
          'pnpm install --frozen-lockfile',
          `--store-dir ${PNPM_STORE_SANDBOX}`,
          '--network-concurrency 8',
          '--fetch-timeout 300000',
          '--fetch-retries 5',
        ].join(' '),
        timeoutMs: 1_200_000,
      },
    ],
  },
};

// Nothing is copied from the host: copying the monorepo's node_modules
// exceeded the 60 s copy timeout, and its macOS binaries are useless in the
// Linux container anyway. The install hook above does a clean Linux install.
const copyToWorktree: string[] = [];

// Repo-wide type-check/lint/test via turbo can run silently for over 10 min
// (Sandcastle's default idle limit), which killed the implementer mid-check.
const AGENT_IDLE_TIMEOUT_SECONDS = 1800;

// Prompt arguments are substituted before Sandcastle runs the prompt's
// !`command` blocks, so text from an issue must never carry a backtick (or a
// {{placeholder}}) into a prompt.
const promptSafe = (text: string): string => text.replace(/[`{}]/g, "'");

export const sandcastleSandboxes = (host: Host): Sandboxes => {
  mkdirSync(PNPM_STORE_HOST, { recursive: true });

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
    const options = {
      branch,
      baseBranch: `origin/${BASE_BRANCH}`,
      sandbox: installSandbox(),
      hooks: installHooks,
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
  ): IssueSandbox => ({
    implement: async (task: Task) => {
      await sandbox.run({
        name: 'implementer',
        maxIterations: 100,
        agent: AGENTS.implementer,
        idleTimeoutSeconds: AGENT_IDLE_TIMEOUT_SECONDS,
        promptFile: './.sandcastle/implement-prompt.md',
        promptArgs: {
          TASK_ID: String(task.issue),
          ISSUE_TITLE: promptSafe(task.title),
          BRANCH: task.branch,
        },
      });
    },
    hasWork: () => isAheadOfBase(branch),
    review: async (task: Task) => {
      await sandbox.run({
        name: 'reviewer',
        maxIterations: 1,
        agent: AGENTS.reviewer,
        idleTimeoutSeconds: AGENT_IDLE_TIMEOUT_SECONDS,
        promptFile: './.sandcastle/review-prompt.md',
        promptArgs: { BRANCH: task.branch, BASE: `origin/${BASE_BRANCH}` },
      });
    },
    writePrBody: async (task: Task) => {
      const pr = await sandbox.run({
        name: 'pr-writer',
        maxIterations: 1,
        agent: AGENTS.prWriter,
        idleTimeoutSeconds: AGENT_IDLE_TIMEOUT_SECONDS,
        promptFile: './.sandcastle/pr-prompt.md',
        promptArgs: {
          TASK_ID: String(task.issue),
          BRANCH: task.branch,
          BASE: `origin/${BASE_BRANCH}`,
          VARIANT_NOTE: task.variant
            ? `This is the "${task.variant}" version of #${task.issue}: an independent attempt to compare with any other open PR for the same issue. Say so at the top of the Summary.`
            : '',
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
  });

  return {
    classifyType: async (title, types) => {
      const result = await sandcastle.run({
        sandbox: docker({ runArgs: HARDENING_RUN_ARGS }),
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

    // New branches fork from the latest develop, not from the current branch.
    fetchBase: async () => {
      await host.run('git', ['fetch', 'origin', BASE_BRANCH]);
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
