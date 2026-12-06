// The host run lock, on a real folder in a temporary directory. Run with
// `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { hostRunLock } from './lock.ts';

describe('the host run lock', () => {
  it('is held by one run at a time, names itself to a second run, and is free again once released', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'sandcastle-lock-')), 'run.lock');
    const lock = hostRunLock(dir);

    const first = await lock.acquire();
    assert.equal(first.acquired, true);

    const second = await lock.acquire();
    assert.equal(second.acquired, false);
    if (second.acquired) throw new Error('a second run must not get the lock');
    assert.ok(second.message.includes(dir));
    assert.ok(second.message.includes('remove that folder and start again'));

    if (first.acquired) await first.release();
    assert.equal(existsSync(dir), false);
    assert.equal((await lock.acquire()).acquired, true);
  });
});
