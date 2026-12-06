// The host-wide run lock (the RunLock port): a folder, created atomically, that
// one run holds from its start to its end. A second run finds it and stops before
// it touches the tracker or any branch. A run that crashed leaves it behind, and
// README.md says how to clear it.
//
// No Sandcastle import here: CI runs this module's tests without an install.

import { mkdirSync, rmdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CACHE_HOST } from './golden.ts';
import type { LockResult, RunLock } from './orchestrator.ts';

/** The lock folder on this host, beside the golden install and its lock. */
export const RUN_LOCK_HOST = join(CACHE_HOST, 'run.lock');

export const hostRunLock = (dir: string = RUN_LOCK_HOST): RunLock => ({
  acquire: async (): Promise<LockResult> => {
    mkdirSync(dirname(dir), { recursive: true });
    try {
      mkdirSync(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      return {
        acquired: false,
        message: `Another Sandcastle run holds the lock (${dir}). If no other run is going, remove that folder and start again.`,
      };
    }
    return {
      acquired: true,
      release: () => {
        rmdirSync(dir);
      },
    };
  },
});
