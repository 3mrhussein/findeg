// Sandcastle orchestration for FindEg: one pull request per issue.
//
//   Phase 1 (Plan):    The planner reads the ready-for-agent issues, builds a
//                      dependency graph and outputs a <plan> JSON of unblocked
//                      issues. Issues that an open PR already closes are dropped.
//   Phase 2 (Execute): Per issue, in one sandbox on a branch forked from
//                      origin/develop: the implementer works the issue; if the
//                      branch has commits, the reviewer refines them and the PR
//                      writer writes the pull request body.
//   Phase 3 (Publish): Per issue, on the host: push the branch as
//                      `<type>/<id>-sandcastle` and open a PR against develop
//                      (or update the open one). Nothing is merged locally, so
//                      every issue can be accepted or rejected on its own.
//
// Usage:
//   pnpm sandcastle
//
// Work on chosen issues instead of planning (the open-PR rule does not apply),
// e.g. a second version of an issue to compare with its open PR:
//   SANDCASTLE_ISSUES=493 SANDCASTLE_TYPE=feat SANDCASTLE_VARIANT=v2 pnpm sandcastle

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import * as sandcastle from '@ai-hero/sandcastle';
import { docker } from '@ai-hero/sandcastle/sandboxes/docker';
import { z } from 'zod';
// The repo's own PR-title rules, shared with the `PR title` CI check.
import { decidePrTitleSuggestion } from '../.github/scripts/ci-policy.mjs';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

// Maximum number of plan→execute→publish cycles before stopping.
const MAX_ITERATIONS = 1;

// Every issue branch forks from, and every PR targets, this branch.
const BASE_BRANCH = 'develop';

// Default agent for each phase. Change models and effort here, not at the
// call sites below.
const AGENTS = {
  // Dependency analysis across the whole backlog benefits from deep reasoning.
  planner: sandcastle.claudeCode('claude-opus-5-5'),
  // Implementers run many iterations; a fast, cheap model keeps cost down.
  implementer: sandcastle.claudeCode('claude-haiku-5-5'),
  // Reviewers read one diff each and are the quality gate for Haiku's work.
  reviewer: sandcastle.claudeCode('claude-sonnet-5-5', { effort: 'high' }),
  // The PR writer summarises one reviewed branch for a human reviewer.
  prWriter: sandcastle.claudeCode('claude-sonnet-5-5'),
};

// Branch types the repo's branch policy accepts (see .github/scripts).
const BRANCH_TYPES = [
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'perf',
  'test',
  'build',
  'ci',
  'chore',
  'revert',
] as const;

// The planner emits its plan as JSON inside <plan> tags; Output.object
// extracts and validates it against this schema.
const planSchema = z.object({
  issues: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      branch: z.string(),
      type: z.enum(BRANCH_TYPES),
    }),
  ),
});
type Issue = z.infer<typeof planSchema>['issues'][number];

// Install hooks only for worktree phases. The planner bind-mounts the real
// checkout (no branch), so a `pnpm install` there would rewrite the host's
// node_modules with Linux binaries.
//
// Every install sandbox shares one pnpm store on the host (PNPM_STORE_HOST),
// so packages download once and later installs reuse them. Without it, each
// sandbox downloaded ~1,200 packages from scratch, and parallel sandboxes
// timed out on the registry (pnpm error 23, "aborted due to timeout"). pnpm's
// store is safe for concurrent installs. Lower network concurrency, a longer
// fetch timeout and more retries cover the first, cold run.
const PNPM_STORE_HOST = join(homedir(), '.cache', 'sandcastle', 'pnpm-store');
const PNPM_STORE_SANDBOX = '/home/agent/.pnpm-store';
mkdirSync(PNPM_STORE_HOST, { recursive: true });

// The env applies to the agent's own commands too, not only the hook:
// - pnpm_config_store_dir: an agent's own `pnpm install` uses the shared store.
//   Without it pnpm put a store inside the worktree (.pnpm-store/).
// - CI: pnpm otherwise stops on a no-TTY "purge modules?" prompt.
// - TURBO_CACHE_DIR: the worktree's .git points at the host repo path, so turbo
//   resolved its cache under /Users/... and failed with an IO error.
const installSandbox = () =>
  docker({
    mounts: [{ hostPath: PNPM_STORE_HOST, sandboxPath: PNPM_STORE_SANDBOX }],
    env: {
      pnpm_config_store_dir: PNPM_STORE_SANDBOX,
      CI: 'true',
      TURBO_CACHE_DIR: '/tmp/turbo-cache',
    },
  });

// Repo-wide type-check/lint/test via turbo can run silently for over 10 min
// (Sandcastle's default idle limit), which killed the implementer mid-check.
const AGENT_IDLE_TIMEOUT_SECONDS = 1800;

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

// Optional manual mode (see Usage above).
const MANUAL_ISSUES = (process.env.SANDCASTLE_ISSUES ?? '').split(',').filter(Boolean);
if (MANUAL_ISSUES.some((id: string) => !/^\d+$/.test(id))) {
  throw new Error(`SANDCASTLE_ISSUES must be comma-separated issue numbers`);
}
const MANUAL_TYPE = z.enum(BRANCH_TYPES).parse(process.env.SANDCASTLE_TYPE ?? 'feat');
const VARIANT = process.env.SANDCASTLE_VARIANT ?? '';
if (VARIANT && !/^[a-z0-9-]+$/.test(VARIANT)) {
  throw new Error(`SANDCASTLE_VARIANT must be kebab-case, got "${VARIANT}"`);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Runs a command on the host and returns its stdout. Throws on a non-zero exit.
const run = async (command: string, args: string[]): Promise<string> => {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(child, 'close');
  let out = '';
  for await (const chunk of child.stdout) {
    out += String(chunk);
  }
  await closed;
  if (child.exitCode !== 0) {
    throw new Error(
      `${command} ${args.slice(0, 2).join(' ')} failed with exit code ${child.exitCode}`,
    );
  }
  return out.trim();
};

// True when `branch` has commits origin/develop doesn't. Review and publish
// ask git rather than trusting this cycle's `commits`: a branch an earlier
// cycle advanced but never published gets no new commits when its issue comes
// round again, so gating on `commits.length` would strand it.
const isAheadOfBase = async (branch: string): Promise<boolean> => {
  const count = await run('git', ['rev-list', '--count', `origin/${BASE_BRANCH}..${branch}`]).catch(
    () => '0',
  );
  return Number(count) > 0;
};

// Security: this repo is public, so anyone can open or comment on an issue.
// Agents only ever see text from these authors, and only issues they opened
// are worked. The prompts apply the same rule inside their `gh` commands.
const TRUSTED_ASSOCIATIONS = ['OWNER', 'MEMBER', 'COLLABORATOR'];
const TRUSTED_BOTS = ['findeg-claude', 'findeg-codex'];

const isTrustedIssue = async (id: string): Promise<boolean> => {
  const out = await run('gh', [
    'api',
    'graphql',
    '-F',
    'owner={owner}',
    '-F',
    'name={repo}',
    '-F',
    `number=${id}`,
    '-f',
    'query=query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){issue(number:$number){authorAssociation author{login __typename}}}}',
    '--jq',
    '.data.repository.issue',
  ]);
  const issue = JSON.parse(out) as {
    authorAssociation: string;
    author: { login: string; __typename: string } | null;
  };
  return (
    TRUSTED_ASSOCIATIONS.includes(issue.authorAssociation) ||
    (issue.author?.__typename === 'Bot' && TRUSTED_BOTS.includes(issue.author.login))
  );
};

// Prompt arguments are substituted before Sandcastle runs the prompt's
// !`command` blocks, so text from an issue must never carry a backtick (or a
// {{placeholder}}) into a prompt.
const promptSafe = (text: string): string => text.replace(/[`{}]/g, "'");

// Security: the planner runs with the host checkout mounted, and the host
// later runs git (which runs hooks) and this script from that checkout. Any
// change an agent makes to hooks, git config or the Sandcastle files there
// stops the run before the host acts on it.
const gitCommonDir = await run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir']);
// Only small folders are walked recursively. .sandcastle is read one level
// deep: its logs/ and worktrees/ (gigabytes of node_modules) are agent output.
const filesUnder = (dir: string, recursive: boolean): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort()
    : [];
const hostFingerprint = (): string => {
  const hash = createHash('sha256');
  for (const path of [
    ...filesUnder('.husky', true),
    ...filesUnder('.sandcastle', false),
    ...filesUnder(join(gitCommonDir, 'hooks'), true),
    join(gitCommonDir, 'config'),
  ]) {
    hash.update(path).update(existsSync(path) ? readFileSync(path) : '');
  }
  return hash.digest('hex');
};
const HOST_FINGERPRINT = hostFingerprint();
const assertHostUnchanged = (when: string): void => {
  if (hostFingerprint() !== HOST_FINGERPRINT) {
    throw new Error(
      `Host hooks, git config or .sandcastle files changed ${when}. Stopping before the host runs git. Inspect the checkout.`,
    );
  }
};

// Issue numbers that an open pull request closes. The planner is told to skip
// them; this host-side check enforces it, so an issue that already has a PR
// never gets a second, competing branch. Throws if `gh` fails (fail closed).
// It only sees PRs that say "Closes #N"; the planner also reads issue comments.
const issuesWithOpenPr = async (): Promise<Set<string>> => {
  const out = await run('gh', [
    'pr',
    'list',
    '--state',
    'open',
    '--limit',
    '200',
    '--json',
    'closingIssuesReferences',
    '--jq',
    '[.[].closingIssuesReferences[].number]',
  ]);
  return new Set((JSON.parse(out) as number[]).map(String));
};

// Sandcastle reuses an existing worktree for the branch and first runs
// `git fetch origin <branch>` inside a fixed 30 s limit; on a slow link that
// timed out (WorktreeTimeoutError). A worktree with no commits ahead of base
// and no uncommitted changes holds no work, so remove it (and its branch) and
// let Sandcastle fork a fresh one from origin/develop without a fetch.
const dropEmptyWorktree = async (branch: string): Promise<void> => {
  const path = join('.sandcastle', 'worktrees', branch.replaceAll('/', '-'));
  if (!existsSync(path) || (await isAheadOfBase(branch))) {
    return;
  }
  if ((await run('git', ['-C', path, 'status', '--porcelain'])) !== '') {
    return;
  }
  await run('git', ['worktree', 'remove', '--force', path]);
  await run('git', ['branch', '-D', branch]);
  console.log(`  removed empty worktree for ${branch}`);
};

// Worktree setup can still hit the 30 s limit on a slow link; try once more.
const createSandboxWithRetry = async (branch: string) => {
  const options = {
    branch,
    baseBranch: `origin/${BASE_BRANCH}`,
    sandbox: installSandbox(),
    hooks: installHooks,
    copyToWorktree,
  };
  try {
    return await sandcastle.createSandbox(options);
  } catch (error) {
    if (!String(error).includes('WorktreeTimeoutError')) {
      throw error;
    }
    console.log(`  worktree setup for ${branch} timed out; retrying once`);
    return sandcastle.createSandbox(options);
  }
};

const plannedIssues = async (): Promise<Issue[]> => {
  if (MANUAL_ISSUES.length > 0) {
    return Promise.all(
      MANUAL_ISSUES.map(async (id: string) => ({
        id,
        title: await run('gh', ['issue', 'view', id, '--json', 'title', '--jq', '.title']),
        branch: `sandcastle/issue-${id}`,
        type: MANUAL_TYPE,
      })),
    );
  }

  const plan = await sandcastle.run({
    sandbox: docker(),
    name: 'planner',
    // Structured output requires maxIterations: 1.
    maxIterations: 1,
    agent: AGENTS.planner,
    promptFile: './.sandcastle/plan-prompt.md',
    output: sandcastle.Output.object({ tag: 'plan', schema: planSchema }),
  });

  assertHostUnchanged('during planning');
  const withOpenPr = await issuesWithOpenPr();
  for (const issue of plan.output.issues) {
    if (withOpenPr.has(issue.id)) {
      console.log(`  skip ${issue.id}: an open pull request already closes it`);
    }
  }
  return plan.output.issues.filter((i) => !withOpenPr.has(i.id));
};

// Drops any issue not opened by a trusted author (fail closed).
const trustedOnly = async (issues: Issue[]): Promise<Issue[]> => {
  const trusted = await Promise.all(issues.map((issue) => isTrustedIssue(issue.id)));
  return issues.filter((issue, i) => {
    if (!trusted[i]) {
      console.log(`  skip ${issue.id}: not opened by a maintainer`);
    }
    return trusted[i];
  });
};

// A variant gets its own local and remote branch, so it never touches the
// main attempt or its PR.
const localBranch = (issue: Issue) => (VARIANT ? `${issue.branch}-${VARIANT}` : issue.branch);
const remoteBranch = (issue: Issue) =>
  `${issue.type}/${issue.id}-sandcastle${VARIANT ? `-${VARIANT}` : ''}`;

// Pushes the branch and opens a PR against develop, or updates the open one.
const publish = async (issue: Issue, body: string): Promise<string> => {
  const local = localBranch(issue);
  const remote = remoteBranch(issue);
  // Hooks are off: an agent must never be able to run code on the host via git.
  await run('git', [
    '-c',
    'core.hooksPath=/dev/null',
    'push',
    '--no-verify',
    'origin',
    `${local}:refs/heads/${remote}`,
  ]);

  const existing = await run('gh', [
    'pr',
    'list',
    '--state',
    'open',
    '--head',
    remote,
    '--json',
    'url',
    '--jq',
    '.[0].url // ""',
  ]);
  if (existing) {
    return `${existing} (updated)`;
  }

  const suggestion = decidePrTitleSuggestion({
    head: remote,
    issueTitle: issue.title,
    commitSubject: undefined,
    currentTitle: undefined,
  });
  if (!suggestion.ok) {
    throw new Error(`No PR title for ${remote}: ${suggestion.reason}`);
  }
  const title = VARIANT ? `${suggestion.title} (${VARIANT})` : suggestion.title;
  const bodyFile = join(mkdtempSync(join(tmpdir(), 'sandcastle-pr-')), 'body.md');
  writeFileSync(bodyFile, `${body.trim()}\n\n${suggestion.body}`);
  return run('gh', [
    'pr',
    'create',
    '--base',
    BASE_BRANCH,
    '--head',
    remote,
    '--title',
    title,
    '--body-file',
    bodyFile,
  ]);
};

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------

for (let iteration = 1; iteration <= MAX_ITERATIONS; iteration++) {
  console.log(`\n=== Iteration ${iteration}/${MAX_ITERATIONS} ===\n`);

  // Phase 1: Plan
  const issues = await trustedOnly(await plannedIssues());
  if (issues.length === 0) {
    console.log('No unblocked issues to work on. Exiting.');
    break;
  }
  console.log(`Planning complete. ${issues.length} issue(s) to work in parallel:`);
  for (const issue of issues) {
    console.log(`  ${issue.id}: ${issue.title} → ${localBranch(issue)} → ${remoteBranch(issue)}`);
  }

  // New branches fork from the latest develop, not from the current branch.
  await run('git', ['fetch', 'origin', BASE_BRANCH]);

  // Phase 2: Execute + review + write the PR body, one sandbox per issue.
  // Promise.allSettled means one failing pipeline doesn't cancel the others.
  const settled = await Promise.allSettled(
    issues.map(async (issue) => {
      const branch = localBranch(issue);
      await dropEmptyWorktree(branch);
      const sandbox = await createSandboxWithRetry(branch);

      try {
        await sandbox.run({
          name: 'implementer',
          maxIterations: 100,
          agent: AGENTS.implementer,
          idleTimeoutSeconds: AGENT_IDLE_TIMEOUT_SECONDS,
          promptFile: './.sandcastle/implement-prompt.md',
          promptArgs: { TASK_ID: issue.id, ISSUE_TITLE: promptSafe(issue.title), BRANCH: branch },
        });

        if (!(await isAheadOfBase(branch))) {
          return undefined;
        }

        await sandbox.run({
          name: 'reviewer',
          maxIterations: 1,
          agent: AGENTS.reviewer,
          idleTimeoutSeconds: AGENT_IDLE_TIMEOUT_SECONDS,
          promptFile: './.sandcastle/review-prompt.md',
          promptArgs: { BRANCH: branch, BASE: `origin/${BASE_BRANCH}` },
        });

        const pr = await sandbox.run({
          name: 'pr-writer',
          maxIterations: 1,
          agent: AGENTS.prWriter,
          idleTimeoutSeconds: AGENT_IDLE_TIMEOUT_SECONDS,
          promptFile: './.sandcastle/pr-prompt.md',
          promptArgs: {
            TASK_ID: issue.id,
            BRANCH: branch,
            BASE: `origin/${BASE_BRANCH}`,
            VARIANT_NOTE: VARIANT
              ? `This is the "${VARIANT}" version of #${issue.id}: an independent attempt to compare with any other open PR for the same issue. Say so at the top of the Summary.`
              : '',
          },
        });
        // sandbox.run() has no structured output, so read the last <pr-body>
        // block from the agent's output.
        const body = [...pr.stdout.matchAll(/<pr-body>([\s\S]*?)<\/pr-body>/g)].at(-1)?.[1];
        if (!body?.trim()) {
          throw new Error('PR writer emitted no <pr-body> block');
        }
        return body;
      } finally {
        await sandbox.close();
      }
    }),
  );

  // Phase 3: Publish each finished branch as its own PR.
  assertHostUnchanged('while the agents ran');
  for (const [i, issue] of issues.entries()) {
    const outcome = settled[i];
    if (outcome?.status === 'rejected') {
      console.error(`  ✗ ${issue.id} (${localBranch(issue)}) failed: ${outcome.reason}`);
      continue;
    }
    if (outcome?.value === undefined) {
      console.log(`  - ${issue.id}: no commits ahead of ${BASE_BRANCH}, nothing to publish`);
      continue;
    }
    try {
      console.log(`  ✓ ${issue.id}: ${await publish(issue, outcome.value)}`);
    } catch (error) {
      console.error(`  ✗ ${issue.id}: publish failed: ${String(error)}`);
    }
  }
}

console.log('\nAll done.');
