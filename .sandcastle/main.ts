// Sandcastle orchestration for FindEg: one pull request per issue.
//
// A run, driven through the run orchestrator (orchestrator.ts):
//   Lock:    the host-wide run lock (lock.ts). A second run stops here, before it
//            touches the tracker or any branch.
//   Preflight: the host checks the tokens, the GitHub credentials, the Colima VM
//            and the sandbox image (preflight.ts). A failed check stops the run
//            before any sandbox starts. Setup: README.md.
//   Choose:  one GitHub query returns the ready-for-agent frontier (no model
//            chooses the work). Each issue's branch type comes from its
//            `type:<type>` label, or from a cheap model that sees its title. A
//            spec (an issue with sub-issues) is never picked; its tickets are.
//   Prepare: fetch develop and the selected branches once, fast-failing on a
//            slow link (fetch.ts); create each spec branch from origin/develop
//            if origin lacks it; bring the golden install (golden.ts) up to date
//            with develop, so each new worktree starts with a clone of its Linux
//            node_modules (ADR-0021).
//   Execute: per issue, in one sandbox on `<type>/<id>-sandcastle`, forked from
//            origin/develop (a ticket: from its spec branch), at most 2 sandboxes
//            at once: the implementer works the issue one iteration at a time,
//            running only targeted checks. After each iteration the host pushes
//            the new commits, and a standalone issue's first push opens its draft
//            PR. If the branch has commits, the reviewer refines them, then the
//            harness runs the gate (type-check, lint and unit tests of the
//            affected packages) with no model. A failed gate goes back to the
//            implementer's session, then the reviewer and the gate run again,
//            within the implementer's cap of 5 iterations. A standalone issue's
//            passing gate is pushed, and the required `CI / Gate` check on that
//            head is awaited: red CI goes back to the implementer the same way.
//            Then the PR writer writes the pull request body, from the gate's and
//            CI's results, to a file in the worktree.
//   Publish: per issue, on the host. A standalone issue whose gate and CI are
//            green: the host reads that body and marks its draft PR ready with it.
//            Otherwise the PR stays a draft, with the reason in the run log.
//            Nothing is merged locally, so every issue can be accepted or rejected
//            alone. A ticket: no PR.
//            A merger agent merges its branch into the spec branch, the harness
//            runs the gate on the spec branch, then the spec branch is pushed,
//            the ticket is closed at the merge commit and its branch is deleted.
//            One ticket merges at a time. A failure leaves the ticket open for
//            the next run. After each merge the spec's draft PR is opened (the
//            first merge) or updated: its body lists the spec's tickets.
//            A run cycles: after a cycle's merges the frontier is read again, and
//            the tickets they unblocked start, up to SANDCASTLE_CYCLES cycles.
//   Summary: the run's PRs get one comment each: a standalone issue's PR, or a
//            spec's PR for its tickets. It lists the phases, outcomes, durations
//            and tokens of the run.
// Every phase (model, effort, timing, tokens, outcome, decision), agent stream
// event, skip and outcome is appended to .sandcastle/logs/run-<time>.jsonl.
//
// Usage:
//   pnpm sandcastle
//
// Work on chosen issues instead of the frontier (only the author check
// applies), e.g. a second version of an issue to compare with its open PR:
//   SANDCASTLE_ISSUES=493 SANDCASTLE_TYPE=feat SANDCASTLE_VARIANT=v2 pnpm sandcastle
//
// Limits and resources are defaults; each can be overridden for one run:
//   SANDCASTLE_ITERATIONS        implementer iterations per issue per run (5)
//   SANDCASTLE_PARALLEL          issue sandboxes at once (2)
//   SANDCASTLE_CPUS              each sandbox's CPU cap (2)
//   SANDCASTLE_MEMORY_GIB        each sandbox's memory cap, in GiB (4)
//   SANDCASTLE_TURBO_CONCURRENCY turbo tasks at once inside a sandbox (2)
//   SANDCASTLE_CYCLES            cycles down the ticket graph per run (1): after a
//                                cycle's merges, the tickets they unblocked start
//   SANDCASTLE_FAILED_ATTEMPTS   failed runs an issue or ticket may have, counted from
//                                its PR's summaries, before it is handed to a human (3)
//
// The implementer's model and effort, for one run (the comparison arm); the
// defaults are in agents.ts:
//   SANDCASTLE_IMPLEMENTER_MODEL    e.g. claude-sonnet-5-5
//   SANDCASTLE_IMPLEMENTER_EFFORT   low, medium, high, xhigh or max

import { existsSync, readFileSync } from 'node:fs';
import { defaultImageName } from '@ai-hero/sandcastle/sandboxes/docker';
import { agentSettings } from './agents.ts';
import { FAST_FETCH_ENV } from './fetch.ts';
import { githubTracker } from './github.ts';
import { createHost } from './host.ts';
import { hostRunLock } from './lock.ts';
import { DEFAULT_LIMITS, runSandcastle, type RunMode } from './orchestrator.ts';
import { requiredVm, sandcastlePreflight } from './preflight.ts';
import { jsonlRunLog } from './run-log.ts';
import { DEFAULT_RESOURCES, sandcastleSandboxes } from './sandboxes.ts';

// A slow link fails each git transfer in seconds (fetch.ts). Set on this
// process, so Sandcastle's own git calls under a worktree setup inherit it.
Object.assign(process.env, FAST_FETCH_ENV);

// A positive number from the environment, or the default when it is unset.
const fromEnv = (name: string, fallback: number, integer = true): number => {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!(value > 0) || (integer && !Number.isInteger(value))) {
    throw new Error(`${name} must be a positive ${integer ? 'integer' : 'number'}, got "${raw}"`);
  }
  return value;
};
const limits = {
  implementerIterations: fromEnv('SANDCASTLE_ITERATIONS', DEFAULT_LIMITS.implementerIterations),
  parallelSandboxes: fromEnv('SANDCASTLE_PARALLEL', DEFAULT_LIMITS.parallelSandboxes),
  cycles: fromEnv('SANDCASTLE_CYCLES', DEFAULT_LIMITS.cycles),
  failedAttempts: fromEnv('SANDCASTLE_FAILED_ATTEMPTS', DEFAULT_LIMITS.failedAttempts),
};
const resources = {
  cpus: fromEnv('SANDCASTLE_CPUS', DEFAULT_RESOURCES.cpus, false),
  memoryGiB: fromEnv('SANDCASTLE_MEMORY_GIB', DEFAULT_RESOURCES.memoryGiB),
  turboConcurrency: fromEnv('SANDCASTLE_TURBO_CONCURRENCY', DEFAULT_RESOURCES.turboConcurrency),
};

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

// Each role's model and effort are in agents.ts; the implementer's can be switched
// for this run.
const agents = agentSettings(process.env);
const implementer = agents.implementer;
console.log(`Implementer: ${implementer.model}, effort ${implementer.effort ?? 'default'}`);

const host = await createHost();
const runLog = jsonlRunLog();
console.log(`Run log: ${runLog.path}`);

const { exitCode } = await runSandcastle({
  mode,
  variant: VARIANT || undefined,
  lock: hostRunLock(),
  tracker: githubTracker(host),
  sandboxes: sandcastleSandboxes(host, { resources, agents, runLog }),
  preflight: sandcastlePreflight({
    host,
    envFile: existsSync('.sandcastle/.env') ? readFileSync('.sandcastle/.env', 'utf8') : undefined,
    processEnv: process.env,
    dockerfile: readFileSync('.sandcastle/Dockerfile', 'utf8'),
    image: defaultImageName(process.cwd()),
    vm: requiredVm(limits.parallelSandboxes, resources),
  }),
  runLog,
  limits,
});

console.log(exitCode === 0 ? '\nAll done.' : '\nDone, with failures (see above).');
process.exitCode = exitCode;
