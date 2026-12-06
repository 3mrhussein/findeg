// Behaviour of a whole Sandcastle run, seen through the run orchestrator's seam.
// Every port is an in-memory fake: no GitHub, Docker, network or model call.
// Run with `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// CI's `PR title` check, which every PR the run opens must pass.
import { decidePrTitle } from '../.github/scripts/ci-policy.mjs';
import {
  runSandcastle,
  type GateResult,
  type IssueSandbox,
  type Preflight,
  type RunMode,
  type RunRecord,
  type Sandboxes,
  type Tracker,
  type TrackedIssue,
} from './orchestrator.ts';

// An issue every frontier rule accepts: opened by the owner, labelled with its type, free.
const issue = (number: number, overrides: Partial<TrackedIssue> = {}): TrackedIssue => ({
  number,
  title: `Issue ${number}`,
  labels: ['ready-for-agent', 'type:feat'],
  author: { login: 'owner', isBot: false, association: 'OWNER' },
  openBlockers: 0,
  subIssues: { total: 0, completed: 0 },
  parent: null,
  assignees: 0,
  closingPrs: [],
  ...overrides,
});

// The PRs opened, and the ones marked ready, by URL. Each PR's events (`open-draft`,
// `open-pr`, `ready`) go to the branch's log, shared with fakeSandboxes.
const fakeTracker = (
  issues: TrackedIssue[],
  openPrs: Record<string, string> = {},
  events: Record<string, string[]> = {},
) => {
  const prs: { head: string; base: string; title: string; body: string; draft: boolean }[] = [];
  const ready: { url: string; body: string }[] = [];
  // A PR opened in this run is open for the rest of it, as on GitHub.
  const urlOf = (index: number) => `https://github.test/pull/${index + 1}`;
  const tracker: Tracker = {
    readyIssues: async () => issues,
    issue: async (number) => issues.find((candidate) => candidate.number === number),
    openPrFor: async (branch) => {
      const index = prs.findIndex((pr) => pr.head === branch);
      return openPrs[branch] ?? (index === -1 ? undefined : urlOf(index));
    },
    openPr: async (pr) => {
      prs.push(pr);
      events[pr.head]?.push(pr.draft ? 'open-draft' : 'open-pr');
      return urlOf(prs.length - 1);
    },
    markReady: async (url, body) => {
      ready.push({ url, body });
      const head = prs[Number(/\d+$/.exec(url)?.[0]) - 1]?.head;
      if (head !== undefined) events[head]?.push('ready');
    },
  };
  return { tracker, prs, ready };
};

const GATE_COMMAND = 'turbo run type-check lint test --affected';

const gateResult = (passed: boolean): GateResult => ({
  passed,
  command: GATE_COMMAND,
  exitCode: passed ? 0 : 1,
  output: passed ? 'Tasks: 6 successful' : 'src/index.ts(3,7): error TS2322',
  durationMs: 1000,
});

// Each branch's sandbox records what ran in it, in order: `implement` (one
// iteration), `push`, `follow-up:<gate output>`, `review`, `gate` and `pr-body`.
// `implementerIterations` is how many iterations the implementer needs before
// it signals completion; a branch in `empty` never commits; a branch in
// `stopAfter` throws once it has run that many iterations (a run stopped midway).
const fakeSandboxes = ({
  answers = {},
  failing = [],
  empty = [],
  gates = {},
  implementerIterations = 1,
  stopAfter = {},
  events = {},
}: {
  answers?: Record<string, string>;
  failing?: string[];
  empty?: string[];
  /** Each branch's gate results, in order; the last repeats. Default: it passes. */
  gates?: Record<string, boolean[]>;
  /** Iterations each branch's implementer needs before it signals completion. */
  implementerIterations?: number;
  /** Branch → the number of iterations after which the run stops there. */
  stopAfter?: Record<string, number>;
  /** Receives each branch's log; pass the same object to fakeTracker to interleave PR events. */
  events?: Record<string, string[]>;
} = {}) => {
  const classified: string[] = [];
  const prepared: (readonly string[])[] = [];
  const ran: string[] = [];
  const pushed: string[] = [];
  let open = 0;
  let mostOpen = 0;
  const sandboxes: Sandboxes = {
    classifyType: async (title) => {
      classified.push(title);
      const answer = answers[title];
      if (answer === undefined) throw new Error(`no scripted answer for "${title}"`);
      return answer;
    },
    prepareBase: async (branches) => {
      prepared.push(branches);
    },
    open: async (branch) => {
      ran.push(branch);
      open++;
      mostOpen = Math.max(mostOpen, open);
      const log = (events[branch] = [] as string[]);
      const results = gates[branch] ?? [true];
      let gateRuns = 0;
      let iterations = 0;
      const sandbox: IssueSandbox = {
        implementIteration: async () => {
          iterations++;
          log.push('implement');
          // Yields, so other issues' sandboxes can open meanwhile.
          await new Promise((resolve) => setTimeout(resolve, 1));
          if (failing.includes(branch)) throw new Error('agent exited with code 1');
          if (stopAfter[branch] !== undefined && iterations > stopAfter[branch]) {
            throw new Error('run stopped');
          }
          return { completed: iterations >= implementerIterations };
        },
        followUp: async (_task, gate) => {
          log.push(`follow-up:${gate.output}`);
        },
        hasWork: async () => !empty.includes(branch) && iterations > 0,
        review: async () => {
          log.push('review');
        },
        runGate: async () => {
          log.push('gate');
          return gateResult(results[Math.min(gateRuns++, results.length - 1)] ?? true);
        },
        writePrBody: async (task, gate) => {
          log.push('pr-body');
          return `## Summary\n\nWork for #${task.issue}.\n\n## Evidence\n\n${gate.command}: ${gate.passed ? 'passed' : 'failed'}`;
        },
        close: async () => {
          open--;
        },
      };
      return sandbox;
    },
    push: async (branch) => {
      // Pushes after each iteration repeat; the list names each branch pushed.
      if (!pushed.includes(branch)) pushed.push(branch);
      events[branch]?.push('push');
    },
  };
  return { sandboxes, classified, prepared, ran, pushed, events, mostOpen: () => mostOpen };
};

const memoryRunLog = () => {
  const records: RunRecord[] = [];
  return { runLog: { append: (record: RunRecord) => void records.push(record) }, records };
};

const FRONTIER: RunMode = { kind: 'frontier' };

// Every check passes unless it is given the problems to report.
const passingPreflight = (problems: string[] = []): Preflight => ({
  check: async () => problems,
});

const run = async ({
  mode = FRONTIER,
  variant,
  tracker,
  sandboxes,
  preflight = passingPreflight(),
  runLog = memoryRunLog().runLog,
  limits,
  print = () => {},
}: {
  mode?: RunMode;
  variant?: string;
  tracker: Tracker;
  sandboxes: Sandboxes;
  preflight?: Preflight;
  runLog?: { append: (record: RunRecord) => void };
  limits?: Parameters<typeof runSandcastle>[0]['limits'];
  print?: (line: string) => void;
}) => runSandcastle({ mode, variant, tracker, sandboxes, preflight, runLog, limits, print });

const gateRecords = (records: RunRecord[]) =>
  records.flatMap((record) =>
    record.kind === 'gate'
      ? [
          {
            pass: record.pass,
            passed: record.passed,
            implementerIterations: record.implementerIterations,
          },
        ]
      : [],
  );

describe('the frontier', () => {
  it('runs every eligible issue, in issue-number order, with no model choosing them', async () => {
    const { tracker, prs } = fakeTracker([issue(7), issue(3), issue(5)]);
    const { sandboxes, classified, pushed } = fakeSandboxes();

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(classified, []);
    assert.deepEqual(pushed, ['feat/3-sandcastle', 'feat/5-sandcastle', 'feat/7-sandcastle']);
    assert.deepEqual(
      prs.map((pr) => pr.head),
      ['feat/3-sandcastle', 'feat/5-sandcastle', 'feat/7-sandcastle'],
    );
  });

  it('skips an issue with an open native blocker, and selects it once the blocker closes', async () => {
    const blocked = fakeTracker([issue(4, { openBlockers: 1 })]);
    const first = fakeSandboxes();
    const firstLog = memoryRunLog();

    await run({ tracker: blocked.tracker, sandboxes: first.sandboxes, runLog: firstLog.runLog });

    assert.deepEqual(first.ran, []);
    assert.deepEqual(firstLog.records, [
      { kind: 'skip', issue: 4, reason: 'blocked by 1 open issue' },
    ]);

    const unblocked = fakeTracker([issue(4, { openBlockers: 0 })]);
    const next = fakeSandboxes();

    await run({ tracker: unblocked.tracker, sandboxes: next.sandboxes });

    assert.deepEqual(next.ran, ['feat/4-sandcastle']);
  });

  it('skips a parent whose sub-issues are not all completed, and runs one whose are', async () => {
    const { tracker } = fakeTracker([
      issue(10, { title: 'Spec: a big change', subIssues: { total: 4, completed: 1 } }),
      issue(11, { subIssues: { total: 2, completed: 2 } }),
    ]);
    const { sandboxes, ran } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ran, ['feat/11-sandcastle']);
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip'),
      [{ kind: 'skip', issue: 10, reason: '3 of 4 sub-issues are not completed' }],
    );
  });

  it('skips an assigned issue', async () => {
    const { tracker } = fakeTracker([issue(12, { assignees: 1 })]);
    const { sandboxes, ran } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ran, []);
    assert.deepEqual(records, [{ kind: 'skip', issue: 12, reason: 'assigned' }]);
  });

  it('skips an issue that an open PR closes, its own Sandcastle PR included', async () => {
    const { tracker } = fakeTracker([
      issue(20, { closingPrs: [{ number: 90, state: 'OPEN', head: 'fix/20-by-hand' }] }),
      issue(21, { closingPrs: [{ number: 91, state: 'OPEN', head: 'feat/21-sandcastle' }] }),
      issue(22, {
        closingPrs: [
          { number: 92, state: 'CLOSED', head: 'feat/22-sandcastle' },
          { number: 93, state: 'MERGED', head: 'feat/22-first-part' },
        ],
      }),
    ]);
    const { sandboxes, ran } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ran, ['feat/22-sandcastle']);
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip'),
      [
        { kind: 'skip', issue: 20, reason: 'open PR #90 closes it' },
        { kind: 'skip', issue: 21, reason: 'open PR #91 closes it' },
      ],
    );
  });

  it('runs only issues opened by a maintainer or one of the repo bots', async () => {
    const { tracker } = fakeTracker([
      issue(30, { author: { login: 'owner', isBot: false, association: 'OWNER' } }),
      issue(31, { author: { login: 'teammate', isBot: false, association: 'MEMBER' } }),
      issue(32, { author: { login: 'helper', isBot: false, association: 'COLLABORATOR' } }),
      issue(33, { author: { login: 'findeg-claude', isBot: true, association: 'NONE' } }),
      issue(34, { author: { login: 'findeg-codex', isBot: true, association: 'NONE' } }),
      issue(35, { author: { login: 'stranger', isBot: false, association: 'NONE' } }),
      issue(36, { author: { login: 'past-pr-author', isBot: false, association: 'CONTRIBUTOR' } }),
      issue(37, { author: { login: 'findeg-claude', isBot: false, association: 'NONE' } }),
      issue(38, { author: { login: 'other-app', isBot: true, association: 'NONE' } }),
      issue(39, { author: null }),
    ]);
    const { sandboxes, ran } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(
      ran,
      [30, 31, 32, 33, 34].map((n) => `feat/${n}-sandcastle`),
    );
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip'),
      [35, 36, 37, 38, 39].map((n) => ({
        kind: 'skip',
        issue: n,
        reason: "not opened by a maintainer or one of the repo's bots",
      })),
    );
  });
});

describe('the branch type', () => {
  it('comes from a type label without asking a model', async () => {
    const { tracker } = fakeTracker([issue(40, { labels: ['ready-for-agent', 'type:docs'] })]);
    const { sandboxes, classified, ran } = fakeSandboxes();

    await run({ tracker, sandboxes });

    assert.deepEqual(classified, []);
    assert.deepEqual(ran, ['docs/40-sandcastle']);
  });

  it('skips an issue whose type labels disagree', async () => {
    const { tracker } = fakeTracker([
      issue(47, { labels: ['ready-for-agent', 'type:feat', 'type:fix'] }),
      issue(48, { labels: ['ready-for-agent', 'type:fix', 'type:fix'] }),
    ]);
    const { sandboxes, classified, ran } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(classified, []);
    assert.deepEqual(ran, ['fix/48-sandcastle']);
    assert.deepEqual(records[0], {
      kind: 'skip',
      issue: 47,
      reason: 'more than one type label: type:feat, type:fix',
    });
  });

  it('comes from the issue title alone when the issue has no type label', async () => {
    const { tracker } = fakeTracker([
      issue(41, { title: 'Crash when the cart is empty', labels: ['ready-for-agent', 'type:bug'] }),
    ]);
    const { sandboxes, classified, ran } = fakeSandboxes({
      answers: { 'Crash when the cart is empty': 'fix' },
    });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(classified, ['Crash when the cart is empty']);
    assert.deepEqual(ran, ['fix/41-sandcastle']);
    assert.deepEqual(records[0], {
      kind: 'select',
      issue: 41,
      branch: 'fix/41-sandcastle',
      typeFrom: 'classifier',
    });
  });

  it('skips the issue when the model answers anything but a branch type', async () => {
    const { tracker } = fakeTracker([
      issue(42, { title: 'Ship it now', labels: ['ready-for-agent'] }),
      issue(43, { title: 'Patch production', labels: ['ready-for-agent'] }),
      issue(44, { title: 'Tidy up', labels: ['ready-for-agent'] }),
    ]);
    const { sandboxes, ran } = fakeSandboxes({
      answers: { 'Ship it now': 'feature', 'Patch production': 'hotfix', 'Tidy up': ' chore\n' },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, ['chore/44-sandcastle']);
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip'),
      [
        {
          kind: 'skip',
          issue: 42,
          reason: 'the type classifier answered "feature", not a branch type',
        },
        {
          kind: 'skip',
          issue: 43,
          reason: 'the type classifier answered "hotfix", not a branch type',
        },
      ],
    );
  });

  it('skips the issue and fails the run when the classifier call fails', async () => {
    const { tracker } = fakeTracker([
      issue(45, { title: 'No scripted answer', labels: ['ready-for-agent'] }),
      issue(46),
    ]);
    const { sandboxes, ran } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ran, ['feat/46-sandcastle']);
    assert.deepEqual(records[0], {
      kind: 'skip',
      issue: 45,
      reason: 'the type classifier failed: Error: no scripted answer for "No scripted answer"',
    });
  });
});

describe('manual mode', () => {
  it('runs the chosen issues with the chosen type, whatever the frontier rules say', async () => {
    const { tracker } = fakeTracker([
      issue(50),
      issue(51, {
        labels: ['ready-for-human', 'type:docs'],
        openBlockers: 2,
        subIssues: { total: 1, completed: 0 },
        assignees: 1,
        closingPrs: [{ number: 95, state: 'OPEN', head: 'fix/51-by-hand' }],
      }),
    ]);
    const { sandboxes, classified, ran } = fakeSandboxes();

    const result = await run({
      mode: { kind: 'manual', issues: [51], type: 'fix' },
      tracker,
      sandboxes,
    });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(classified, []);
    assert.deepEqual(ran, ['fix/51-sandcastle']);
  });

  it('still runs only issues opened by a maintainer or one of the repo bots', async () => {
    const { tracker } = fakeTracker([
      issue(52, { author: { login: 'stranger', isBot: false, association: 'NONE' } }),
      issue(53),
    ]);
    const { sandboxes, ran } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({
      mode: { kind: 'manual', issues: [52, 53, 54], type: 'feat' },
      tracker,
      sandboxes,
      runLog,
    });

    assert.deepEqual(ran, ['feat/53-sandcastle']);
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip'),
      [
        { kind: 'skip', issue: 52, reason: "not opened by a maintainer or one of the repo's bots" },
        { kind: 'skip', issue: 54, reason: 'no such issue' },
      ],
    );
  });

  it('gives a variant its own branch and PR, beside the open PR of the main attempt', async () => {
    const { tracker, prs } = fakeTracker(
      [
        issue(55, {
          title: 'Add bulk cancel',
          closingPrs: [{ number: 96, state: 'OPEN', head: 'feat/55-sandcastle' }],
        }),
      ],
      { 'feat/55-sandcastle': 'https://github.test/pull/96' },
    );
    const { sandboxes, pushed } = fakeSandboxes();

    await run({
      mode: { kind: 'manual', issues: [55], type: 'feat' },
      variant: 'v2',
      tracker,
      sandboxes,
    });

    assert.deepEqual(pushed, ['feat/55-sandcastle-v2']);
    assert.deepEqual(
      prs.map(({ head, base, title }) => ({ head, base, title })),
      [
        {
          head: 'feat/55-sandcastle-v2',
          base: 'develop',
          title: 'Feature | #55 | Add bulk cancel (v2)',
        },
      ],
    );
    for (const pr of prs) assert.equal(decidePrTitle(pr).ok, true, decidePrTitle(pr).reason);
  });
});

describe('publishing', () => {
  it('opens one PR per issue against develop, titled by the shared PR-title policy', async () => {
    const { tracker, prs, ready } = fakeTracker([issue(60, { title: 'add dispatch button' })]);
    const { sandboxes, pushed } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(pushed, ['feat/60-sandcastle']);
    assert.equal(prs.length, 1);
    assert.equal(prs[0]?.base, 'develop');
    assert.equal(prs[0]?.draft, true);
    assert.equal(prs[0]?.title, 'Feature | #60 | Add dispatch button');
    for (const pr of prs) assert.equal(decidePrTitle(pr).ok, true, decidePrTitle(pr).reason);
    assert.equal(ready.length, 1);
    assert.match(ready[0]?.body ?? '', /^## Summary\n\nWork for #60\./);
    assert.match(
      ready[0]?.body ?? '',
      /## Evidence\n\nturbo run type-check lint test --affected: passed/,
    );
    assert.match(
      ready[0]?.body ?? '',
      /BEGIN_COMMIT_OVERRIDE\nfeat: add dispatch button\nEND_COMMIT_OVERRIDE/,
    );
    assert.deepEqual(records.at(-1), {
      kind: 'outcome',
      issue: 60,
      branch: 'feat/60-sandcastle',
      outcome: 'opened-pr',
      detail: 'https://github.test/pull/1',
      gatePassed: true,
    });
  });

  it('pushes to the open PR of a re-run issue instead of opening a second one', async () => {
    const { tracker, prs } = fakeTracker([issue(61)], {
      'feat/61-sandcastle': 'https://github.test/pull/97',
    });
    const { sandboxes, pushed } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ mode: { kind: 'manual', issues: [61], type: 'feat' }, tracker, sandboxes, runLog });

    assert.deepEqual(pushed, ['feat/61-sandcastle']);
    assert.deepEqual(prs, []);
    assert.deepEqual(records.at(-1), {
      kind: 'outcome',
      issue: 61,
      branch: 'feat/61-sandcastle',
      outcome: 'updated-pr',
      detail: 'https://github.test/pull/97',
      gatePassed: true,
    });
  });

  it('pushes nothing for an issue whose branch has no commits', async () => {
    const { tracker, prs } = fakeTracker([issue(62)]);
    const { sandboxes, pushed } = fakeSandboxes({ empty: ['feat/62-sandcastle'] });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(pushed, []);
    assert.deepEqual(prs, []);
  });

  it('fails the run when an issue fails, and still publishes the others', async () => {
    const { tracker, prs } = fakeTracker([issue(63), issue(64)]);
    const { sandboxes, pushed } = fakeSandboxes({ failing: ['feat/63-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(pushed, ['feat/64-sandcastle']);
    assert.deepEqual(
      prs.map((pr) => pr.head),
      ['feat/64-sandcastle'],
    );
    assert.deepEqual(
      records.filter((record) => record.kind === 'outcome').map((record) => record.outcome),
      ['failed', 'opened-pr'],
    );
  });
});

describe('pushing progress', () => {
  it('pushes after every implementer iteration, and a standalone issue gets its draft PR on the first push', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs, ready } = fakeTracker([issue(90)], {}, events);
    const { sandboxes } = fakeSandboxes({ implementerIterations: 3, events });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(events['feat/90-sandcastle'], [
      'implement',
      'push',
      'open-draft',
      'implement',
      'push',
      'implement',
      'push',
      'review',
      'gate',
      'pr-body',
      'push',
      'ready',
    ]);
    assert.equal(prs.length, 1);
    assert.equal(prs[0]?.draft, true);
    assert.match(prs[0]?.body ?? '', /^Closes #90\n/);
    assert.equal(ready.length, 1);
  });

  it('a run stopped between iterations leaves every pushed commit on GitHub and the draft PR in place', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs, ready } = fakeTracker([issue(91)], {}, events);
    const { sandboxes, pushed } = fakeSandboxes({
      implementerIterations: 3,
      stopAfter: { 'feat/91-sandcastle': 2 },
      events,
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    // Iteration 1 pushed and opened the draft; iteration 2 pushed; iteration 3 never ran.
    assert.deepEqual(events['feat/91-sandcastle'], [
      'implement',
      'push',
      'open-draft',
      'implement',
      'push',
      'implement',
    ]);
    assert.deepEqual(pushed, ['feat/91-sandcastle']);
    assert.equal(prs.length, 1);
    assert.equal(prs[0]?.draft, true);
    assert.equal(ready.length, 0);
    assert.deepEqual(records.at(-1), {
      kind: 'outcome',
      issue: 91,
      branch: 'feat/91-sandcastle',
      outcome: 'failed',
      detail: 'Error: run stopped',
    });
  });

  it('a run that stops before any commit opens no PR', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs } = fakeTracker([issue(92)], {}, events);
    const { sandboxes, pushed } = fakeSandboxes({
      empty: ['feat/92-sandcastle'],
      implementerIterations: 3,
      stopAfter: { 'feat/92-sandcastle': 1 },
      events,
    });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(events['feat/92-sandcastle'], ['implement', 'implement']);
    assert.deepEqual(pushed, []);
    assert.deepEqual(prs, []);
  });

  it('a spec ticket is pushed after every iteration and gets no PR of its own', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs, ready } = fakeTracker([issue(93, { parent: 40 })], {}, events);
    const { sandboxes } = fakeSandboxes({ implementerIterations: 2, events });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(events['feat/93-sandcastle'], [
      'implement',
      'push',
      'implement',
      'push',
      'review',
      'gate',
      'push',
    ]);
    assert.deepEqual(prs, []);
    assert.deepEqual(ready, []);
    assert.deepEqual(records.at(-1), {
      kind: 'outcome',
      issue: 93,
      branch: 'feat/93-sandcastle',
      outcome: 'pushed',
      detail: 'feat/93-sandcastle',
      gatePassed: true,
    });
  });

  it('a re-run never opens a second PR: the open draft gets its pushes and is marked ready', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs, ready } = fakeTracker(
      [issue(94)],
      { 'feat/94-sandcastle': 'https://github.test/pull/98' },
      events,
    );
    const { sandboxes } = fakeSandboxes({ implementerIterations: 2, events });
    const { runLog, records } = memoryRunLog();

    await run({ mode: { kind: 'manual', issues: [94], type: 'feat' }, tracker, sandboxes, runLog });

    assert.deepEqual(prs, []);
    assert.equal(events['feat/94-sandcastle']?.includes('open-draft'), false);
    assert.deepEqual(ready, [{ url: 'https://github.test/pull/98', body: ready[0]?.body ?? '' }]);
    assert.match(ready[0]?.body ?? '', /^## Summary/);
    assert.deepEqual(records.at(-1), {
      kind: 'outcome',
      issue: 94,
      branch: 'feat/94-sandcastle',
      outcome: 'updated-pr',
      detail: 'https://github.test/pull/98',
      gatePassed: true,
    });
  });
});

describe('the gate', () => {
  it('runs once after the reviewer, with no model, and its result is logged', async () => {
    const events: Record<string, string[]> = {};
    const { tracker } = fakeTracker([issue(70)], {}, events);
    const { sandboxes } = fakeSandboxes({ events });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(events['feat/70-sandcastle'], [
      'implement',
      'push',
      'open-draft',
      'review',
      'gate',
      'pr-body',
      'push',
      'ready',
    ]);
    assert.deepEqual(
      records.filter((record) => record.kind === 'gate'),
      [
        {
          kind: 'gate',
          issue: 70,
          branch: 'feat/70-sandcastle',
          pass: 1,
          passed: true,
          command: GATE_COMMAND,
          exitCode: 0,
          durationMs: 1000,
          implementerIterations: 1,
        },
      ],
    );
  });

  it('does not run for a branch with no commits', async () => {
    const events: Record<string, string[]> = {};
    const { tracker } = fakeTracker([issue(71)], {}, events);
    const { sandboxes } = fakeSandboxes({ empty: ['feat/71-sandcastle'], events });

    await run({ tracker, sandboxes });

    assert.deepEqual(events['feat/71-sandcastle'], ['implement']);
  });

  it("sends a failed gate back to the implementer's session, then reviews and gates again", async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs, ready } = fakeTracker([issue(72)], {}, events);
    const { sandboxes } = fakeSandboxes({ gates: { 'feat/72-sandcastle': [false, true] }, events });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(events['feat/72-sandcastle'], [
      'implement',
      'push',
      'open-draft',
      'review',
      'gate',
      'follow-up:src/index.ts(3,7): error TS2322',
      'push',
      'review',
      'gate',
      'pr-body',
      'push',
      'ready',
    ]);
    assert.deepEqual(gateRecords(records), [
      { pass: 1, passed: false, implementerIterations: 1 },
      { pass: 2, passed: true, implementerIterations: 2 },
    ]);
    assert.match(ready[0]?.body ?? '', /--affected: passed/);
  });

  it('stops the implementer at its iteration cap, publishes the work and fails the run', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs, ready } = fakeTracker([issue(73)], {}, events);
    const { sandboxes } = fakeSandboxes({
      implementerIterations: 2,
      gates: { 'feat/73-sandcastle': [false] },
      events,
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    const ran = events['feat/73-sandcastle'] ?? [];
    assert.equal(ran[0], 'implement');
    assert.equal(ran.filter((event) => event.startsWith('follow-up')).length, 3);
    assert.deepEqual(gateRecords(records), [
      { pass: 1, passed: false, implementerIterations: 2 },
      { pass: 2, passed: false, implementerIterations: 3 },
      { pass: 3, passed: false, implementerIterations: 4 },
      { pass: 4, passed: false, implementerIterations: 5 },
    ]);
    assert.ok(ran.includes('pr-body'));
    assert.match(ready[0]?.body ?? '', /--affected: failed/);
    assert.deepEqual(records.at(-1), {
      kind: 'outcome',
      issue: 73,
      branch: 'feat/73-sandcastle',
      outcome: 'opened-pr',
      detail: 'https://github.test/pull/1',
      gatePassed: false,
    });
  });

  it('takes a configured iteration cap', async () => {
    const events: Record<string, string[]> = {};
    const { tracker } = fakeTracker([issue(74)], {}, events);
    const { sandboxes } = fakeSandboxes({
      implementerIterations: 5,
      gates: { 'feat/74-sandcastle': [false] },
      events,
    });

    const result = await run({ tracker, sandboxes, limits: { implementerIterations: 2 } });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(events['feat/74-sandcastle'], [
      'implement',
      'push',
      'open-draft',
      'implement',
      'push',
      'review',
      'gate',
      'pr-body',
      'push',
      'ready',
    ]);
  });
});

describe('parallelism', () => {
  const issues = [80, 81, 82, 83, 84].map((n) => issue(n));

  it('runs at most 2 issue sandboxes at once by default, and still runs every issue', async () => {
    const { tracker, prs } = fakeTracker(issues);
    const { sandboxes, mostOpen } = fakeSandboxes();

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.equal(mostOpen(), 2);
    assert.deepEqual(
      prs.map((pr) => pr.head),
      issues.map((tracked) => `feat/${tracked.number}-sandcastle`),
    );
  });

  it('takes a configured limit', async () => {
    const { tracker } = fakeTracker(issues);
    const { sandboxes, mostOpen } = fakeSandboxes();

    await run({ tracker, sandboxes, limits: { parallelSandboxes: 3 } });

    assert.equal(mostOpen(), 3);
  });

  it('refuses a limit that is not a positive integer, before any sandbox opens', async () => {
    const { tracker } = fakeTracker(issues);
    const { sandboxes, ran } = fakeSandboxes();

    await assert.rejects(
      run({ tracker, sandboxes, limits: { parallelSandboxes: 0 } }),
      /parallelSandboxes limit must be a positive integer/,
    );
    assert.deepEqual(ran, []);
  });
});

describe('preflight', () => {
  // The messages the host's checks report, one per failed check: a missing
  // token, a GitHub credential that fails or lacks a permission, an agents'
  // token that cannot read, a small VM and a stale image.
  const failures = [
    'CLAUDE_CODE_OAUTH_TOKEN is empty. Set it in .sandcastle/.env.',
    'The host GitHub credential is missing. Run `gh auth login`.',
    'The host GitHub credential failed authentication: HTTP 401.',
    'The host GitHub credential cannot push to 3mrhussein/findeg.',
    'GH_TOKEN (the agents) cannot read issues. Grant Issues: read.',
    'The Colima VM has 2 CPUs and 4 GiB. Resize it: colima stop && colima start --cpu 6 --memory 12',
    'Image sandcastle:findeg does not match .sandcastle/Dockerfile. Rebuild it: pnpm sandcastle:image',
  ];

  for (const problem of failures) {
    it(`stops before any sandbox starts when a check fails, and names it: ${problem.slice(0, 40)}`, async () => {
      const { tracker } = fakeTracker([issue(90), issue(91)]);
      const { sandboxes, ran, prepared, classified } = fakeSandboxes({
        answers: { 'Issue 90': 'feat', 'Issue 91': 'feat' },
      });
      const { runLog, records } = memoryRunLog();
      const printed: string[] = [];

      const result = await run({
        tracker,
        sandboxes,
        runLog,
        preflight: passingPreflight([problem]),
        print: (line) => printed.push(line),
      });

      assert.equal(result.exitCode, 1);
      assert.deepEqual(ran, []);
      assert.deepEqual(prepared, []);
      assert.deepEqual(classified, []);
      assert.ok(printed.some((line) => line.includes(problem)));
      assert.deepEqual(records, [{ kind: 'preflight', problems: [problem] }]);
    });
  }

  it('reads no tracker and opens no sandbox when several checks fail, and reports each', async () => {
    let reads = 0;
    const { tracker } = fakeTracker([issue(92)]);
    const counted: Tracker = {
      ...tracker,
      readyIssues: async () => {
        reads++;
        return tracker.readyIssues();
      },
    };
    const { sandboxes, ran } = fakeSandboxes();
    const printed: string[] = [];
    const problems = [failures[0] as string, failures[5] as string];

    const result = await run({
      tracker: counted,
      sandboxes,
      preflight: passingPreflight(problems),
      print: (line) => printed.push(line),
    });

    assert.equal(result.exitCode, 1);
    assert.equal(reads, 0);
    assert.deepEqual(ran, []);
    for (const problem of problems) assert.ok(printed.some((line) => line.includes(problem)));
  });

  it('runs as usual when every check passes, preparing the base for the selected branches first', async () => {
    const { tracker, prs } = fakeTracker([issue(93), issue(94, { labels: ['type:fix'] })]);
    const { sandboxes, prepared } = fakeSandboxes();

    const result = await run({ tracker, sandboxes, preflight: passingPreflight() });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(prepared, [['feat/93-sandcastle', 'fix/94-sandcastle']]);
    assert.equal(prs.length, 2);
  });
});
