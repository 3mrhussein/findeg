// The golden install: one Linux `node_modules` for the latest develop, kept on
// the host and cloned into each issue's worktree (ADR-0021).
//
//   prepare (once per run)            clone (once per new worktree)
//   ~/.cache/sandcastle/golden  ───►  .sandcastle/worktrees/<branch>
//   a detached worktree of            every node_modules folder, copy-on-write,
//   origin/develop, installed         by a host onWorktreeReady hook
//   inside the sandbox image
//
// The golden worktree is installed at /home/agent/workspace, the path every
// sandbox mounts its worktree at: pnpm writes that absolute path into the
// .bin shims, so the clones only work at the same path.
//
// No Sandcastle import here: CI runs this module's tests without an install.

import { existsSync, mkdirSync, readdirSync, rmdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Host } from './host.ts';
import { BASE_BRANCH } from './orchestrator.ts';

/** Where Sandcastle mounts each worktree inside a sandbox. */
export const SANDBOX_WORKSPACE = '/home/agent/workspace';
/** The pnpm store path inside a container. node_modules/.modules.yaml records it. */
export const PNPM_STORE_SANDBOX = '/home/agent/.pnpm-store';

/** Sandcastle's caches on the host. */
export const CACHE_HOST = join(homedir(), '.cache', 'sandcastle');
/** The golden install, shared by every worktree of this repo on this host. */
export const GOLDEN_HOST = join(CACHE_HOST, 'golden');
/** Only the prepare container mounts the store: sandboxes get a complete node_modules. */
export const PNPM_STORE_HOST = join(CACHE_HOST, 'pnpm-store');
// Held while a run prepares the golden install, so two runs never install into it at once.
const LOCK_HOST = join(CACHE_HOST, 'golden.lock');

// Folders never searched for node_modules: git's own, build output, and
// Sandcastle's issue worktrees.
const SKIPPED = new Set(['.git', '.next', '.turbo', '.sandcastle']);

/** Every node_modules folder under `root` that is not inside another one, sorted. */
export const nodeModulesDirs = (root: string): string[] => {
  const found: string[] = [];
  const walk = (relative: string): void => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      if (!entry.isDirectory() || SKIPPED.has(entry.name)) continue;
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.name === 'node_modules') found.push(path);
      else walk(path);
    }
  };
  walk('');
  return found.sort();
};

const shellQuote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

// APFS and btrfs/XFS clone file by file, so a copy of ~58k files takes about
// 30 s on macOS but stores no second gigabyte.
const COPY_ON_WRITE: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'cp -cR',
  linux: 'cp -R --reflink=auto',
};

/**
 * A shell command, run in a new worktree, that clones the golden install's
 * node_modules folders into it. A folder the worktree already has (a reused
 * worktree) is left as it is, and so is a package the worktree does not have.
 * It fails at the first failed copy.
 */
export const cloneCommand = (
  golden: string,
  dirs: readonly string[],
  platform: NodeJS.Platform = process.platform,
): string => {
  const cp = COPY_ON_WRITE[platform];
  if (cp === undefined) throw new Error(`No copy-on-write clone for a ${platform} host.`);
  if (dirs.length === 0) return 'true';
  return dirs
    .map(
      (dir) =>
        `{ [ ! -d ${shellQuote(dirname(dir))} ] || [ -e ${shellQuote(dir)} ] || ${cp} ${shellQuote(`${golden}/${dir}`)} ${shellQuote(dir)}; }`,
    )
    .join(' && ');
};

// --init: an init process is PID 1, so the container stops at once on a signal
// instead of after Docker's 10 s grace period. no-new-privileges: no process
// can gain privileges (setuid, file capabilities). Every container uses them.
export const HARDENING_RUN_ARGS = ['--init', '--security-opt', 'no-new-privileges'];

export interface PrepareOptions {
  readonly golden: string;
  readonly store: string;
  /** The sandbox image: the same Node, pnpm and user as the sandboxes. */
  readonly image: string;
  readonly cpus: number;
  readonly memoryGiB: number;
}

/**
 * `docker` arguments for the prepare container: a frozen-lockfile install of
 * the golden worktree, at the sandboxes' workspace path, against the host's
 * pnpm store. It is incremental: seconds when the lockfile has not changed.
 * HUSKY=0: the golden worktree's git dir is the host repo's, so no hooks.
 */
export const prepareDockerArgs = ({
  golden,
  store,
  image,
  cpus,
  memoryGiB,
}: PrepareOptions): string[] => [
  'run',
  '--rm',
  ...HARDENING_RUN_ARGS,
  '--cpus',
  String(cpus),
  '--memory',
  `${memoryGiB}g`,
  '-v',
  `${golden}:${SANDBOX_WORKSPACE}`,
  '-v',
  `${store}:${PNPM_STORE_SANDBOX}`,
  '-w',
  SANDBOX_WORKSPACE,
  '-e',
  'CI=true',
  '-e',
  'HUSKY=0',
  '--entrypoint',
  'pnpm',
  image,
  'install',
  '--frozen-lockfile',
  '--store-dir',
  PNPM_STORE_SANDBOX,
];

/**
 * Brings the golden install to origin/develop (fetch it first) and returns the
 * clone command for new worktrees. Creates the golden worktree on first use.
 * Git runs with hooks off, as for every host git call an agent could influence.
 */
export const prepareGolden = async (
  host: Host,
  options: Pick<PrepareOptions, 'image' | 'cpus' | 'memoryGiB'>,
): Promise<string> => {
  mkdirSync(CACHE_HOST, { recursive: true });
  mkdirSync(PNPM_STORE_HOST, { recursive: true });
  try {
    mkdirSync(LOCK_HOST);
  } catch {
    throw new Error(
      `Another run is preparing the golden install (${LOCK_HOST} exists). If no run is, remove that folder and start again.`,
    );
  }
  try {
    const started = Date.now();
    const commit = await host.run('git', ['rev-parse', `origin/${BASE_BRANCH}^{commit}`]);
    const noHooks = ['-c', 'core.hooksPath=/dev/null'];
    if (existsSync(join(GOLDEN_HOST, '.git'))) {
      await host.run('git', [
        '-C',
        GOLDEN_HOST,
        ...noHooks,
        'checkout',
        '--quiet',
        '--detach',
        '--force',
        commit,
      ]);
    } else {
      // --force: a golden folder deleted by hand leaves its registration behind.
      await host.run('git', [
        ...noHooks,
        'worktree',
        'add',
        '--force',
        '--detach',
        GOLDEN_HOST,
        commit,
      ]);
    }
    await host.run(
      'docker',
      prepareDockerArgs({ golden: GOLDEN_HOST, store: PNPM_STORE_HOST, ...options }),
    );
    console.log(
      `Golden install at ${commit.slice(0, 9)} ready in ${Math.round((Date.now() - started) / 1000)} s`,
    );
    return cloneCommand(GOLDEN_HOST, nodeModulesDirs(GOLDEN_HOST));
  } finally {
    rmdirSync(LOCK_HOST);
  }
};
