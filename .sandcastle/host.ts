// The host side of a run: commands on the maintainer's machine, guarded by the
// host integrity check.
//
// Security: agents run with the host's git directory reachable (worktrees share
// it, and the type classifier mounts the checkout), and the host later runs git
// (which runs hooks) and this script from that checkout. Any change an agent
// makes to hooks, git config, the Sandcastle files or the CI policy this script
// imports stops the run before the host runs another command.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Runs a command on the host and returns its stdout. Its stderr streams to the
// console as it runs; a non-zero exit throws with the end of it. `env` adds to
// the host's environment for this command only.
const exec = async (
  command: string,
  args: string[],
  env: Readonly<Record<string, string>> | undefined,
): Promise<string> => {
  const child = spawn(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: env === undefined ? process.env : { ...process.env, ...env },
  });
  const closed = once(child, 'close');
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk) => (out += String(chunk)));
  child.stderr.on('data', (chunk) => {
    err += String(chunk);
    process.stderr.write(chunk);
  });
  await closed;
  if (child.exitCode !== 0) {
    throw new Error(
      `${command} ${args.slice(0, 2).join(' ')} failed with exit code ${child.exitCode}: ${err.trim().slice(-500)}`,
    );
  }
  return out.trim();
};

// Only small folders are walked recursively. .sandcastle is read one level
// deep: its logs/ and worktrees/ (gigabytes of node_modules) are agent output.
const filesUnder = (dir: string, recursive: boolean): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort()
    : [];

export interface Host {
  /**
   * Runs a command on the host, once the host is known to be unchanged. `env`
   * adds variables for this command only, e.g. an agent's token for its check.
   */
  run(command: string, args: string[], env?: Readonly<Record<string, string>>): Promise<string>;
  /** Throws if hooks, git config or the files this script runs changed since the start. */
  assertUnchanged(): void;
}

export const createHost = async (): Promise<Host> => {
  const gitCommonDir = await exec(
    'git',
    ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    undefined,
  );
  const fingerprint = (): string => {
    const hash = createHash('sha256');
    for (const path of [
      ...filesUnder('.husky', true),
      ...filesUnder('.sandcastle', false),
      ...filesUnder(join('.github', 'scripts'), true),
      ...filesUnder(join(gitCommonDir, 'hooks'), true),
      join(gitCommonDir, 'config'),
    ]) {
      hash.update(path).update(existsSync(path) ? readFileSync(path) : '');
    }
    return hash.digest('hex');
  };
  const atStart = fingerprint();
  const assertUnchanged = (): void => {
    if (fingerprint() !== atStart) {
      throw new Error(
        'Host hooks, git config, .sandcastle or .github/scripts files changed during the run. Stopping before the host runs another command. Inspect the checkout.',
      );
    }
  };
  return {
    assertUnchanged,
    run: async (command, args, env) => {
      assertUnchanged();
      return exec(command, args, env);
    },
  };
};
