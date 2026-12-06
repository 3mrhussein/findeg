// Run with `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { retryOnce } from './retry.ts';

const timeout = () => new Error('WorktreeTimeoutError: worktree setup timed out');
const isTimeout = (error: unknown) => String(error).includes('WorktreeTimeoutError');

describe('retryOnce', () => {
  it('returns the first result without retrying', async () => {
    let attempts = 0;
    const result = await retryOnce(
      async () => (++attempts, 'sandbox'),
      isTimeout,
      () => assert.fail('no retry expected'),
    );
    assert.equal(result, 'sandbox');
    assert.equal(attempts, 1);
  });

  it('retries once after a timeout, and returns the retry', async () => {
    let attempts = 0;
    const retries: number[] = [];
    const result = await retryOnce(
      async () => {
        attempts++;
        if (attempts === 1) throw timeout();
        return 'sandbox';
      },
      isTimeout,
      () => retries.push(attempts),
    );
    assert.equal(result, 'sandbox');
    assert.equal(attempts, 2);
    assert.deepEqual(retries, [1]);
  });

  it('fails with the second timeout, having retried only once', async () => {
    let attempts = 0;
    await assert.rejects(
      retryOnce(
        async () => {
          attempts++;
          throw timeout();
        },
        isTimeout,
        () => {},
      ),
      /WorktreeTimeoutError/,
    );
    assert.equal(attempts, 2);
  });

  it('does not retry an error that is not retryable', async () => {
    let attempts = 0;
    await assert.rejects(
      retryOnce(
        async () => {
          attempts++;
          throw new Error('docker: image not found');
        },
        isTimeout,
        () => assert.fail('no retry expected'),
      ),
      /image not found/,
    );
    assert.equal(attempts, 1);
  });
});
