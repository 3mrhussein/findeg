// The RunLog port as a JSONL file: one timestamped record per line, under
// .sandcastle/logs/ (gitignored) beside Sandcastle's own agent logs.

import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { RunLog } from './orchestrator.ts';

export const jsonlRunLog = (dir = join('.sandcastle', 'logs')): RunLog & { path: string } => {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `run-${new Date().toISOString().replaceAll(':', '-')}.jsonl`);
  return {
    path,
    append: (record) => {
      appendFileSync(path, `${JSON.stringify({ at: new Date().toISOString(), ...record })}\n`);
    },
  };
};
