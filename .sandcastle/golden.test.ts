// The golden install's host side: finding the node_modules folders to clone,
// cloning them into a worktree, and the prepare container's command line.
// No Docker, network or model: the clone runs `cp` on temporary folders.
// Run with `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { cloneCommand, nodeModulesDirs, prepareDockerArgs } from './golden.ts';

const tempDir = (): string => mkdtempSync(join(tmpdir(), 'golden-test-'));

const write = (root: string, path: string, content = 'x'): void => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
};

describe('nodeModulesDirs', () => {
  it('lists every top-level node_modules folder of the root and its packages, in order', () => {
    const root = tempDir();
    write(root, 'node_modules/.modules.yaml');
    write(root, 'packages/orders/node_modules/zod/index.js');
    write(root, 'frontend/storefront/node_modules/next/index.js');
    write(root, 'packages/orders/src/index.ts');

    assert.deepEqual(nodeModulesDirs(root), [
      'frontend/storefront/node_modules',
      'node_modules',
      'packages/orders/node_modules',
    ]);
  });

  it('does not look inside node_modules, .git or build output', () => {
    const root = tempDir();
    write(root, 'node_modules/.pnpm/zod@4/node_modules/zod/index.js');
    write(root, '.git/node_modules/x');
    write(root, 'frontend/storefront/.next/node_modules/x');
    write(root, 'packages/domain/.turbo/node_modules/x');

    assert.deepEqual(nodeModulesDirs(root), ['node_modules']);
  });

  it('finds nothing in a folder with no install', () => {
    const root = tempDir();
    write(root, 'package.json', '{}');

    assert.deepEqual(nodeModulesDirs(root), []);
  });
});

describe('cloneCommand', () => {
  const runIn = (cwd: string, command: string): void => {
    execFileSync('sh', ['-c', command], { cwd, stdio: 'pipe' });
  };

  it('copies each node_modules folder from the golden install into the worktree', () => {
    const golden = tempDir();
    const worktree = tempDir();
    write(golden, 'node_modules/.bin/tsc', '#!/bin/sh\nexec /home/agent/workspace/node_modules/x');
    write(golden, 'packages/orders/node_modules/zod/index.js', 'zod');
    symlinkSync('../../domain', join(golden, 'packages/orders/node_modules/@findeg-domain'));
    mkdirSync(join(worktree, 'packages/orders'), { recursive: true });

    runIn(worktree, cloneCommand(golden, ['node_modules', 'packages/orders/node_modules']));

    assert.match(
      readFileSync(join(worktree, 'node_modules/.bin/tsc'), 'utf8'),
      /\/home\/agent\/workspace/,
    );
    assert.equal(
      readFileSync(join(worktree, 'packages/orders/node_modules/zod/index.js'), 'utf8'),
      'zod',
    );
    // Workspace links stay relative, so they resolve inside the worktree.
    assert.equal(
      readlinkSync(join(worktree, 'packages/orders/node_modules/@findeg-domain')),
      '../../domain',
    );
  });

  it('leaves a node_modules folder the worktree already has, instead of nesting a copy in it', () => {
    const golden = tempDir();
    const worktree = tempDir();
    write(golden, 'node_modules/zod/index.js', 'golden');
    write(worktree, 'node_modules/zod/index.js', 'kept');

    runIn(worktree, cloneCommand(golden, ['node_modules']));

    assert.equal(readFileSync(join(worktree, 'node_modules/zod/index.js'), 'utf8'), 'kept');
    assert.throws(() => readFileSync(join(worktree, 'node_modules/node_modules/zod/index.js')));
  });

  it('skips a package the worktree does not have', () => {
    const golden = tempDir();
    const worktree = tempDir();
    write(golden, 'packages/gone/node_modules/zod/index.js');

    runIn(worktree, cloneCommand(golden, ['packages/gone/node_modules']));

    assert.throws(() => readFileSync(join(worktree, 'packages/gone/node_modules/zod/index.js')));
  });

  it('stops at the first failed copy', () => {
    const worktree = tempDir();

    assert.throws(() => runIn(worktree, cloneCommand(join(worktree, 'missing'), ['node_modules'])));
  });

  it('quotes paths for the shell', () => {
    const command = cloneCommand("/golden/it's here", ['node_modules']);

    assert.match(command, /'\/golden\/it'\\''s here\/node_modules'/);
  });

  it('clones with copy-on-write on macOS and Linux, and refuses other hosts', () => {
    assert.match(cloneCommand('/g', ['node_modules'], 'darwin'), /cp -cR /);
    assert.match(cloneCommand('/g', ['node_modules'], 'linux'), /cp -R --reflink=auto /);
    assert.throws(() => cloneCommand('/g', ['node_modules'], 'win32'), /win32/);
  });

  it('is a no-op when there is nothing to clone', () => {
    assert.equal(cloneCommand('/g', []), 'true');
  });
});

describe('prepareDockerArgs', () => {
  const args = prepareDockerArgs({
    golden: '/Users/me/.cache/sandcastle/golden',
    store: '/Users/me/.cache/sandcastle/pnpm-store',
    image: 'sandcastle:findeg',
    cpus: 2,
    memoryGiB: 4,
  });
  const joined = args.join(' ');

  it('installs the golden worktree at the path every sandbox mounts its worktree at', () => {
    assert.match(joined, /-v \/Users\/me\/\.cache\/sandcastle\/golden:\/home\/agent\/workspace /);
    assert.match(joined, /-w \/home\/agent\/workspace /);
  });

  it('keeps the pnpm store on the host, so a later prepare is incremental', () => {
    assert.match(
      joined,
      /-v \/Users\/me\/\.cache\/sandcastle\/pnpm-store:\/home\/agent\/\.pnpm-store /,
    );
    assert.match(joined, / --store-dir \/home\/agent\/\.pnpm-store/);
  });

  it('runs a short-lived, capped, hardened container from the sandbox image', () => {
    assert.deepEqual(args.slice(0, 2), ['run', '--rm']);
    assert.match(joined, /--init --security-opt no-new-privileges --cpus 2 --memory 4g/);
    assert.match(joined, /--entrypoint pnpm sandcastle:findeg install --frozen-lockfile/);
  });

  it('installs no git hooks: the golden worktree shares the host repo', () => {
    assert.match(joined, /-e HUSKY=0/);
    assert.match(joined, /-e CI=true/);
  });
});
