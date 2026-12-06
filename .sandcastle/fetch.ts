// The run's fetches on the host, before any sandbox opens (#571). git aborts a
// transfer below 1000 B/s for 10 s, so a slow link fails in seconds instead of
// running into Sandcastle's fixed 30 s worktree timeout.
//
// No Sandcastle import here: CI runs this module's tests without an install.

import type { Host } from './host.ts';

/** git's low-speed abort, set in the host's environment for the whole run. */
export const FAST_FETCH_ENV: Readonly<Record<string, string>> = {
  GIT_HTTP_LOW_SPEED_LIMIT: '1000',
  GIT_HTTP_LOW_SPEED_TIME: '10',
};

const COMMAND_ERROR_TAIL = 200;

/**
 * Fetches `base` and each of `branches` that exists on origin. A failed base
 * fetch fails the run. A failed branch fetch is printed and not fatal: Sandcastle
 * reuses the worktree anyway. Returns the branches that were not fetched.
 */
export const fetchForRun = async (
  host: Host,
  base: string,
  branches: readonly string[],
  print: (line: string) => void,
): Promise<string[]> => {
  await host.run('git', ['fetch', 'origin', base]);
  if (branches.length === 0) return [];

  let onOrigin: string[];
  try {
    const listing = await host.run('git', [
      'ls-remote',
      '--heads',
      'origin',
      ...branches.map((branch) => `refs/heads/${branch}`),
    ]);
    onOrigin = listing
      .split('\n')
      .map((line) => line.split('\t')[1]?.replace(/^refs\/heads\//, '') ?? '')
      .filter((name) => name !== '');
  } catch (error) {
    print(
      `  could not list ${branches.length} branch(es) on origin; Sandcastle will fetch them: ${String(error).slice(-COMMAND_ERROR_TAIL)}`,
    );
    return [...branches];
  }
  if (onOrigin.length === 0) return [];

  try {
    await host.run('git', ['fetch', 'origin', ...onOrigin]);
    return [];
  } catch (error) {
    print(
      `  fetch of ${onOrigin.join(', ')} failed; Sandcastle will fetch them: ${String(error).slice(-COMMAND_ERROR_TAIL)}`,
    );
    return onOrigin;
  }
};
