// Behaviour of a whole Sandcastle run, seen through the run orchestrator's seam.
// Every port is an in-memory fake: no GitHub, Docker, network or model call.
// Run with `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// CI's `PR title` check, which every PR the run opens must pass.
import { decidePrTitle } from '../.github/scripts/ci-policy.mjs';
import {
  runSandcastle,
  type IssueSandbox,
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
  assignees: 0,
  closingPrs: [],
  ...overrides,
});

const fakeTracker = (issues: TrackedIssue[], openPrs: Record<string, string> = {}) => {
  const prs: { head: string; base: string; title: string; body: string }[] = [];
  const tracker: Tracker = {
    readyIssues: async () => issues,
    issue: async (number) => issues.find((candidate) => candidate.number === number),
    openPrFor: async (branch) => openPrs[branch],
    openPr: async (pr) => {
      prs.push(pr);
      return `https://github.test/pull/${prs.length}`;
    },
  };
  return { tracker, prs };
};

const fakeSandboxes = ({
  answers = {},
  failing = [],
  empty = [],
}: {
  answers?: Record<string, string>;
  failing?: string[];
  empty?: string[];
} = {}) => {
  const classified: string[] = [];
  const ran: string[] = [];
  const pushed: string[] = [];
  const sandboxes: Sandboxes = {
    classifyType: async (title) => {
      classified.push(title);
      const answer = answers[title];
      if (answer === undefined) throw new Error(`no scripted answer for "${title}"`);
      return answer;
    },
    fetchBase: async () => {},
    open: async (branch) => {
      ran.push(branch);
      const sandbox: IssueSandbox = {
        implement: async () => {
          if (failing.includes(branch)) throw new Error('agent exited with code 1');
        },
        hasWork: async () => !empty.includes(branch),
        review: async () => {},
        writePrBody: async (task) => `## Summary\n\nWork for #${task.issue}.`,
        close: async () => {},
      };
      return sandbox;
    },
    push: async (branch) => {
      pushed.push(branch);
    },
  };
  return { sandboxes, classified, ran, pushed };
};

const memoryRunLog = () => {
  const records: RunRecord[] = [];
  return { runLog: { append: (record: RunRecord) => void records.push(record) }, records };
};

const FRONTIER: RunMode = { kind: 'frontier' };

const run = async ({
  mode = FRONTIER,
  variant,
  tracker,
  sandboxes,
  runLog = memoryRunLog().runLog,
}: {
  mode?: RunMode;
  variant?: string;
  tracker: Tracker;
  sandboxes: Sandboxes;
  runLog?: { append: (record: RunRecord) => void };
}) => runSandcastle({ mode, variant, tracker, sandboxes, runLog, print: () => {} });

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
    const { tracker, prs } = fakeTracker([issue(60, { title: 'add dispatch button' })]);
    const { sandboxes, pushed } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(pushed, ['feat/60-sandcastle']);
    assert.equal(prs.length, 1);
    assert.equal(prs[0]?.base, 'develop');
    assert.equal(prs[0]?.title, 'Feature | #60 | Add dispatch button');
    for (const pr of prs) assert.equal(decidePrTitle(pr).ok, true, decidePrTitle(pr).reason);
    assert.match(prs[0]?.body ?? '', /^## Summary\n\nWork for #60\./);
    assert.match(
      prs[0]?.body ?? '',
      /BEGIN_COMMIT_OVERRIDE\nfeat: add dispatch button\nEND_COMMIT_OVERRIDE/,
    );
    assert.deepEqual(records.at(-1), {
      kind: 'outcome',
      issue: 60,
      branch: 'feat/60-sandcastle',
      outcome: 'opened-pr',
      detail: 'https://github.test/pull/1',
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
