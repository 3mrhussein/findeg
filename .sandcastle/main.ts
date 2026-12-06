// Sandcastle orchestration for FindEg: one pull request per issue.
//
// A run, driven through the run orchestrator (orchestrator.ts):
//   Choose:  one GitHub query returns the ready-for-agent frontier (no model
//            chooses the work). Each issue's branch type comes from its
//            `type:<type>` label, or from a cheap model that sees its title.
//   Execute: per issue, in one sandbox on `<type>/<id>-sandcastle`, forked from
//            origin/develop: the implementer works the issue; if the branch has
//            commits, the reviewer refines them and the PR writer writes the
//            pull request body.
//   Publish: per issue, on the host: push the branch under the same name and
//            open a PR against develop (or leave the open one). Nothing is
//            merged locally, so every issue can be accepted or rejected alone.
// Every skip and outcome is appended to .sandcastle/logs/run-<time>.jsonl.
//
// Usage:
//   pnpm sandcastle
//
// Work on chosen issues instead of the frontier (only the author check
// applies), e.g. a second version of an issue to compare with its open PR:
//   SANDCASTLE_ISSUES=493 SANDCASTLE_TYPE=feat SANDCASTLE_VARIANT=v2 pnpm sandcastle

import { githubTracker } from './github.ts';
import { createHost } from './host.ts';
import { runSandcastle, type RunMode } from './orchestrator.ts';
import { jsonlRunLog } from './run-log.ts';
import { sandcastleSandboxes } from './sandboxes.ts';

const MANUAL_ISSUES = (process.env.SANDCASTLE_ISSUES ?? '').split(',').filter(Boolean);
if (MANUAL_ISSUES.some((id) => !/^\d+$/.test(id))) {
  throw new Error('SANDCASTLE_ISSUES must be comma-separated issue numbers');
}
const VARIANT = process.env.SANDCASTLE_VARIANT ?? '';
if (VARIANT && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(VARIANT)) {
  throw new Error(`SANDCASTLE_VARIANT must be kebab-case, got "${VARIANT}"`);
}
const mode: RunMode =
  MANUAL_ISSUES.length > 0
    ? {
        kind: 'manual',
        issues: MANUAL_ISSUES.map(Number),
        type: process.env.SANDCASTLE_TYPE ?? 'feat',
      }
    : { kind: 'frontier' };

const host = await createHost();
const runLog = jsonlRunLog();
console.log(`Run log: ${runLog.path}`);

const { exitCode } = await runSandcastle({
  mode,
  variant: VARIANT || undefined,
  tracker: githubTracker(host),
  sandboxes: sandcastleSandboxes(host),
  runLog,
});

console.log(exitCode === 0 ? '\nAll done.' : '\nDone, with failures (see above).');
process.exitCode = exitCode;
