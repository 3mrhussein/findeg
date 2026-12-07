// The host's read of the PR writer's body file (#619). Real files in a temporary
// directory. Run with `node --test --import tsx '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { PR_BODY_MAX_BYTES, readPrBodyFile } from './pr-body-file.ts';

describe('reading the PR writer body file', () => {
  let dir: string;
  const path = (name: string): string => join(dir, name);
  const label = 'pr-body.md';

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'pr-body-file-'));
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads a normal regular file as today', () => {
    writeFileSync(path('normal.md'), 'Closes #619\n\nThe body.\n');
    assert.equal(readPrBodyFile(path('normal.md'), label), 'Closes #619\n\nThe body.\n');
  });

  it('reads a body of exactly the cap', () => {
    const body = 'a'.repeat(PR_BODY_MAX_BYTES);
    writeFileSync(path('at-cap.md'), body);
    assert.equal(readPrBodyFile(path('at-cap.md'), label), body);
  });

  it('returns undefined when no file was written', () => {
    assert.equal(readPrBodyFile(path('missing.md'), label), undefined);
  });

  it('rejects a body over the cap', () => {
    writeFileSync(path('over-cap.md'), 'a'.repeat(PR_BODY_MAX_BYTES + 1));
    assert.throws(() => readPrBodyFile(path('over-cap.md'), label), /larger than/);
  });

  it('rejects a symlink without following it', () => {
    const target = path('target.md');
    writeFileSync(target, 'Closes #619\n');
    symlinkSync(target, path('link.md'));
    assert.throws(() => readPrBodyFile(path('link.md'), label), /symlink/);
  });

  it('rejects a symlink to a directory outside the worktree without following it', () => {
    const outside = mkdtempSync(join(tmpdir(), 'pr-body-outside-'));
    try {
      symlinkSync(outside, path('dir-link.md'));
      assert.throws(() => readPrBodyFile(path('dir-link.md'), label), /symlink/);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('rejects a FIFO without reading it', () => {
    execFileSync('mkfifo', [path('fifo.md')]);
    assert.throws(() => readPrBodyFile(path('fifo.md'), label), /not a regular file/);
  });

  it('rejects a directory', () => {
    mkdirSync(path('dir.md'));
    assert.throws(() => readPrBodyFile(path('dir.md'), label), /not a regular file/);
  });
});
