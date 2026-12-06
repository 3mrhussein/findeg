// The run's host fetches, with a fake host. Run with `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Host } from './host.ts';
import { FAST_FETCH_ENV, fetchForRun } from './fetch.ts';

// Git answers per command; `remote` is what ls-remote finds on origin, and a
// `fetch` of a name in `broken` fails.
const fakeGit = ({ remote = [], broken = [] }: { remote?: string[]; broken?: string[] } = {}) => {
  const calls: string[][] = [];
  const host: Host = {
    assertUnchanged: () => {},
    run: async (command, args) => {
      calls.push([command, ...args]);
      if (args[0] === 'ls-remote') {
        return remote.map((name) => `${'a'.repeat(40)}\trefs/heads/${name}`).join('\n');
      }
      if (args[0] === 'fetch') {
        const names = args.slice(2);
        if (names.some((name) => broken.includes(name))) {
          throw new Error(`git fetch failed with exit code 128: transfer rate too low`);
        }
      }
      return '';
    },
  };
  return { host, calls };
};

describe('fetchForRun', () => {
  it('fetches the base branch, then the selected branches that exist on origin', async () => {
    const { host, calls } = fakeGit({ remote: ['feat/1-sandcastle'] });

    const unfetched = await fetchForRun(
      host,
      'develop',
      ['feat/1-sandcastle', 'fix/2-sandcastle'],
      () => {},
    );

    assert.deepEqual(calls, [
      ['git', 'fetch', 'origin', 'develop'],
      [
        'git',
        'ls-remote',
        '--heads',
        'origin',
        'refs/heads/feat/1-sandcastle',
        'refs/heads/fix/2-sandcastle',
      ],
      ['git', 'fetch', 'origin', 'feat/1-sandcastle'],
    ]);
    assert.deepEqual(unfetched, []);
  });

  it('fetches only the base branch when no branch is selected', async () => {
    const { host, calls } = fakeGit();

    await fetchForRun(host, 'develop', [], () => {});

    assert.deepEqual(calls, [['git', 'fetch', 'origin', 'develop']]);
  });

  it('fails the run when the base branch cannot be fetched', async () => {
    const { host } = fakeGit({ broken: ['develop'] });

    await assert.rejects(
      fetchForRun(host, 'develop', ['feat/1-sandcastle'], () => {}),
      /transfer rate too low/,
    );
  });

  it('does not fail on a branch fetch that is too slow: it reports it and returns it', async () => {
    const { host } = fakeGit({ remote: ['feat/1-sandcastle'], broken: ['feat/1-sandcastle'] });
    const printed: string[] = [];

    const unfetched = await fetchForRun(host, 'develop', ['feat/1-sandcastle'], (line) =>
      printed.push(line),
    );

    assert.deepEqual(unfetched, ['feat/1-sandcastle']);
    assert.ok(printed.some((line) => line.includes('feat/1-sandcastle')));
  });

  it('does not fail when the branch listing fails: the branches are left to Sandcastle', async () => {
    const host: Host = {
      assertUnchanged: () => {},
      run: async (_command, args) => {
        if (args[0] === 'ls-remote') throw new Error('ls-remote failed');
        return '';
      },
    };

    const unfetched = await fetchForRun(host, 'develop', ['feat/1-sandcastle'], () => {});

    assert.deepEqual(unfetched, ['feat/1-sandcastle']);
  });
});

describe('FAST_FETCH_ENV', () => {
  it('aborts a transfer below 1000 bytes a second for 10 seconds', () => {
    assert.deepEqual(FAST_FETCH_ENV, {
      GIT_HTTP_LOW_SPEED_LIMIT: '1000',
      GIT_HTTP_LOW_SPEED_TIME: '10',
    });
  });
});
