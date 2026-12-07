// Behaviour of a whole Sandcastle run, seen through the run orchestrator's seam.
// Every port is an in-memory fake: no GitHub, Docker, network or model call.
// Run with `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// CI's `PR title` check, which every PR the run opens must pass.
import { decidePrTitle } from '../.github/scripts/ci-policy.mjs';
import { runSummary } from './run-summary.ts';
import {
  runSandcastle,
  type AgentCall,
  type CiResult,
  type ClosingPr,
  type GateResult,
  type IssueSandbox,
  type MergerSandbox,
  type PhaseRecord,
  type Preflight,
  type PreviousWork,
  type RunLock,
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
  state: 'OPEN',
  labels: ['ready-for-agent', 'type:feat'],
  author: { login: 'owner', isBot: false, association: 'OWNER' },
  openBlockers: 0,
  subIssues: { total: 0, completed: 0 },
  parent: null,
  assignees: 0,
  closingPrs: [],
  ...overrides,
});

// CI's result for a head: green passes, red fails, unknown gives no result in time.
const CI_CONCLUSIONS: Record<CiResult['state'], string> = {
  green: 'success',
  red: 'failure',
  unknown: 'no result in time',
};
const ciResult = (state: CiResult['state']): CiResult => ({
  state,
  conclusion: CI_CONCLUSIONS[state],
  url: 'https://github.test/runs/1',
  summary: state === 'red' ? 'Gate: 2 tests failed' : '',
});

// The fake sandboxes' heads read `<branch>@<commits made so far>`, so a head names
// the branch it is on and moves with each commit.
const branchOfHead = (head: string): string => head.slice(0, head.lastIndexOf('@'));

// The PRs opened, and the ones marked ready, by URL. Each PR's events (`open-draft`,
// `open-pr`, `ready`) go to the branch's log, shared with fakeSandboxes.
// `specLog` collects the spec flow's steps in order, across the tracker and the sandboxes.
// `ci` scripts each branch's CI results, in order; the last repeats. Default: green.
// `checked` lists the heads CI was asked about.
const fakeTracker = (
  issues: TrackedIssue[],
  openPrs: Record<string, string> = {},
  events: Record<string, string[]> = {},
  specLog: string[] = [],
  ci: Record<string, CiResult['state'][]> = {},
  /** PRs and comments from an earlier run, by URL: they are on GitHub before this run starts. */
  seeded: {
    bodies?: Record<string, string>;
    comments?: Record<string, string[]>;
    /** Comments on issues, by number, from an earlier run. */
    issueComments?: Record<number, string[]>;
  } = {},
  /** Issues whose close fails once each, in order: the next close of each one is refused. */
  closeFailures: number[] = [],
) => {
  const pendingCloseFailures = [...closeFailures];
  const prs: { head: string; base: string; title: string; body: string; draft: boolean }[] = [];
  const ready: { url: string; body: string }[] = [];
  const closed: { number: number; comment: string }[] = [];
  const handed: { number: number; comment: string }[] = [];
  const checked: string[] = [];
  const bodies: { url: string; body: string }[] = [];
  const comments: { url: string; body: string }[] = [];
  const issueSummaries: { number: number; body: string }[] = [];
  const ciRuns: Record<string, number> = {};
  // A PR opened in this run is open for the rest of it, as on GitHub.
  const urlOf = (index: number) => `https://github.test/pull/${index + 1}`;
  const tracker: Tracker = {
    ciGate: async (head) => {
      checked.push(head);
      const branch = branchOfHead(head);
      const results = ci[branch] ?? ['green'];
      const runs = ciRuns[branch] ?? 0;
      ciRuns[branch] = runs + 1;
      const state = results[Math.min(runs, results.length - 1)] ?? 'green';
      events[branch]?.push(`ci:${state}`);
      return ciResult(state);
    },
    readyIssues: async () => issues,
    // Every open issue with sub-issues: a spec, labelled or not.
    openSpecs: async () =>
      issues.filter((candidate) => candidate.state === 'OPEN' && candidate.subIssues.total > 0),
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
    closeIssue: async (number, comment) => {
      const refused = pendingCloseFailures.indexOf(number);
      if (refused !== -1) {
        pendingCloseFailures.splice(refused, 1);
        throw new Error(`GitHub refused to close #${number}`);
      }
      closed.push({ number, comment });
      specLog.push(`close:#${number}`);
    },
    // A spec's sub-issues are the issues whose native parent it is; one is closed once it
    // is closed on GitHub, or once the run closed it.
    subIssues: async (number) =>
      issues
        .filter((candidate) => candidate.parent?.number === number)
        .map((candidate) => ({
          number: candidate.number,
          title: candidate.title,
          state:
            candidate.state === 'CLOSED' ||
            closed.some((close) => close.number === candidate.number)
              ? 'CLOSED'
              : 'OPEN',
        })),
    updatePrBody: async (url, body) => {
      bodies.push({ url, body });
    },
    commentPr: async (url, body) => {
      comments.push({ url, body });
    },
    commentIssue: async (number, body) => {
      issueSummaries.push({ number, body });
    },
    issueComments: async (number) => [
      ...(seeded.issueComments?.[number] ?? []),
      ...closed.filter((close) => close.number === number).map((close) => close.comment),
      ...issueSummaries.filter((summary) => summary.number === number).map((s) => s.body),
    ],
    prBody: async (url) => {
      const index = Number(/\d+$/.exec(url)?.[0]) - 1;
      return seeded.bodies?.[url] ?? prs[index]?.body ?? '';
    },
    prComments: async (url) => [
      ...(seeded.comments?.[url] ?? []),
      ...comments.filter((comment) => comment.url === url).map((comment) => comment.body),
    ],
    handOver: async (number, comment) => {
      handed.push({ number, comment });
    },
  };
  return { tracker, prs, ready, closed, checked, bodies, comments, issueSummaries, handed };
};

const GATE_COMMAND = 'turbo run type-check lint test --affected';

// What one fake agent iteration reports: fixed tokens, under a model named for its role.
const TOKENS = { input: 100, cacheRead: 2000, cacheWrite: 300, output: 50 };
const agentCall = (role: string, completed = false, iterations = 1): AgentCall => ({
  model: `fake-${role}`,
  effort: 'default',
  tokens: Array.from({ length: iterations }, () => TOKENS),
  completionSignal: completed ? '<promise>COMPLETE</promise>' : undefined,
});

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
  remote = [],
  commitLog = {},
  answers = {},
  failing = [],
  empty = [],
  gates = {},
  implementerIterations = 1,
  mergeFailing = [],
  afterMergeGates = {},
  specGates = {},
  specLog = [],
  stopAfter = {},
  events = {},
  headMoves = [],
  unpushed = [],
  specBodyOmits = [],
  closingLines = {},
  alreadyMerged = [],
  onSpecGate = () => {},
}: {
  /** Branches already on origin, from an earlier run. */
  remote?: string[];
  /** Each branch's commits, newest first, as one line each. */
  commitLog?: Record<string, string[]>;
  answers?: Record<string, string>;
  failing?: string[];
  empty?: string[];
  /** Each branch's gate results, in order; the last repeats. Default: it passes. */
  gates?: Record<string, boolean[]>;
  /** Iterations each branch's implementer needs before it signals completion. */
  implementerIterations?: number;
  /** Ticket branches the merger leaves unmerged. */
  mergeFailing?: string[];
  /** Each ticket branch's after-merge gate results, in order; the last repeats. */
  afterMergeGates?: Record<string, boolean[]>;
  /** Each spec branch's spec gate results, in order; the last repeats. Default: it passes. */
  specGates?: Record<string, boolean[]>;
  specLog?: string[];
  /** Branch → the number of iterations after which the run stops there. */
  stopAfter?: Record<string, number>;
  /** Receives each branch's log; pass the same object to fakeTracker to interleave PR events. */
  events?: Record<string, string[]>;
  /** Branches whose head the PR writer moves by one commit it does not push. */
  headMoves?: string[];
  /** Branches whose pushes never reach origin. */
  unpushed?: string[];
  /** Spec PR body lines the spec PR writer leaves out: `#<n>` drops a ticket, `sha:<n>` its merge commit. */
  specBodyOmits?: string[];
  /** Branch → the first line its PR writer writes; `''` leaves it out. Default: `Closes #<issue>`. */
  closingLines?: Record<string, string>;
  /** Ticket branches already merged into their spec branch, as an earlier run left them. */
  alreadyMerged?: string[];
  /** Runs as each spec gate starts: a test changes the tickets then, as a maintainer would. */
  onSpecGate?: () => void;
} = {}) => {
  // The first line of a PR body the writer writes for `branch` closing issue `number`.
  const closingBlock = (branch: string, number: number): string[] => {
    const line = closingLines[branch] ?? `Closes #${number}`;
    return line === '' ? [] : [line, ''];
  };
  const opened: { branch: string; base: string }[] = [];
  const ensured: string[] = [];
  const merged = new Set<string>(alreadyMerged);
  // The merge commit each ticket branch reached its spec branch at, in this run.
  const mergedAt: Record<string, string> = {};
  const commits: Record<string, string> = {};
  const classified: string[] = [];
  const prepared: (readonly string[])[] = [];
  const ran: string[] = [];
  const pushed: string[] = [];
  // Commits each branch has made, and the head each push sent to GitHub.
  const made: Record<string, number> = {};
  const pushedHeads: string[] = [];
  // The head origin has for each branch: what its last push sent.
  const pushedAt: Record<string, string> = {};
  // The previous-work context each branch's implementer was given, by branch.
  const contexts: Record<string, PreviousWork | undefined> = {};
  const headOf = (branch: string) => `${branch}@${made[branch] ?? 0}`;
  let open = 0;
  let mostOpen = 0;
  const sandboxes: Sandboxes = {
    classifyType: async (title) => {
      classified.push(title);
      const answer = answers[title];
      if (answer === undefined) throw new Error(`no scripted answer for "${title}"`);
      return { answer, call: agentCall('type-classifier') };
    },
    prepareBase: async (branches) => {
      prepared.push(branches);
    },
    open: async (branch, base) => {
      ran.push(branch);
      opened.push({ branch, base });
      open++;
      mostOpen = Math.max(mostOpen, open);
      const log = (events[branch] = [] as string[]);
      const results = gates[branch] ?? [true];
      let gateRuns = 0;
      let iterations = 0;
      const sandbox: IssueSandbox = {
        implementIteration: async (task) => {
          iterations++;
          contexts[branch] = task.previous;
          made[branch] = (made[branch] ?? 0) + 1;
          log.push('implement');
          // Yields, so other issues' sandboxes can open meanwhile.
          await new Promise((resolve) => setTimeout(resolve, 1));
          if (failing.includes(branch)) throw new Error('agent exited with code 1');
          if (stopAfter[branch] !== undefined && iterations > stopAfter[branch]) {
            throw new Error('run stopped');
          }
          return agentCall('implementer', iterations >= implementerIterations);
        },
        followUp: async (_task, gate) => {
          made[branch] = (made[branch] ?? 0) + 1;
          log.push(`follow-up:${gate.output}`);
          return agentCall('implementer');
        },
        followUpCi: async (_task, ci) => {
          made[branch] = (made[branch] ?? 0) + 1;
          log.push(`follow-up-ci:${ci.summary}`);
          return agentCall('implementer');
        },
        hasWork: async () => !empty.includes(branch) && iterations > 0,
        review: async () => {
          log.push('review');
          return agentCall('reviewer');
        },
        runGate: async () => {
          log.push('gate');
          return gateResult(results[Math.min(gateRuns++, results.length - 1)] ?? true);
        },
        writePrBody: async (task, gate, ci) => {
          log.push('pr-body');
          if (headMoves.includes(branch)) made[branch] = (made[branch] ?? 0) + 1;
          return {
            body: [
              ...closingBlock(branch, task.issue),
              `## Summary\n\nWork for #${task.issue}.\n\n## Evidence\n\n${gate.command}: ${gate.passed ? 'passed' : 'failed'}\n\nCI / Gate: ${ci.conclusion} ${ci.url}`,
            ].join('\n'),
            call: agentCall('pr-writer'),
          };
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
      pushedHeads.push(headOf(branch));
      if (!unpushed.includes(branch)) pushedAt[branch] = commits[branch] ?? headOf(branch);
      events[branch]?.push('push');
      // The spec flow's log names only spec branch pushes.
      if (ensured.includes(branch)) specLog.push(`push:${branch}`);
    },
    ensureSpecBranch: async (branch) => {
      ensured.push(branch);
    },
    openSpec: async (specBranch) => {
      let ticket = '';
      const gateRuns: Record<string, number> = {};
      let specGateRuns = 0;
      // The merger's session: a merge starts it. A resume with no session throws, as the
      // real sandbox does. A spec follow-up with no session starts a new one instead.
      let session = false;
      const resume = (step: string): AgentCall => {
        if (!session) throw new Error(`The merger's session for ${specBranch} cannot be resumed.`);
        specLog.push(step);
        return agentCall('merger');
      };
      const resumeOrStart = (step: string): AgentCall => {
        if (!session) {
          session = true;
          specLog.push(`merger-session:${specBranch}`);
        }
        return resume(step);
      };
      const merger: MergerSandbox = {
        merge: async (task) => {
          ticket = task.ticketBranch;
          session = true;
          specLog.push(`merge:${task.ticketBranch}`);
          if (!mergeFailing.includes(task.ticketBranch)) {
            merged.add(task.ticketBranch);
            commits[specBranch] = `${specBranch}@merge-commit-of-${task.issue}`;
            mergedAt[task.ticketBranch] = commits[specBranch];
          }
          return agentCall('merger');
        },
        followUp: async (task) => resume(`merge-follow-up:${task.ticketBranch}`),
        // One gate port for both gates: the orchestrator names the phase, not the port.
        // A gate right after a merge (or its follow-up) is the after-merge gate; any
        // other gate runs once every ticket is merged, so it is the spec gate.
        runGate: async () => {
          const last = specLog.at(-1) ?? '';
          const afterMerge = last.startsWith('merge:') || last.startsWith('merge-follow-up:');
          if (afterMerge) {
            specLog.push(`after-merge:${ticket}`);
            const results = afterMergeGates[ticket] ?? [true];
            const runs = gateRuns[ticket] ?? 0;
            gateRuns[ticket] = runs + 1;
            return gateResult(results[Math.min(runs, results.length - 1)] ?? true);
          }
          specLog.push(`spec-gate:${specBranch}`);
          onSpecGate();
          const results = specGates[specBranch] ?? [true];
          const runs = specGateRuns++;
          return gateResult(results[Math.min(runs, results.length - 1)] ?? true);
        },
        followUpSpec: async (spec, gate) =>
          resumeOrStart(`spec-follow-up:${spec.branch}:${gate.exitCode}`),
        followUpSpecCi: async (spec, ci) =>
          resumeOrStart(`spec-follow-up-ci:${spec.branch}:${ci.state}`),
        writeSpecPrBody: async (spec, gate, ci, tickets) => {
          specLog.push('spec-pr-body');
          if (headMoves.includes(specBranch)) commits[specBranch] = `${specBranch}@moved-after-ci`;
          const lines = tickets.flatMap((ticket) =>
            specBodyOmits.includes(`#${ticket.number}`)
              ? []
              : [
                  `- #${ticket.number}: ${specBodyOmits.includes(`sha:${ticket.number}`) ? 'none' : (ticket.mergeCommit ?? 'none')}`,
                ],
          );
          return {
            body: [
              ...closingBlock(specBranch, spec.number),
              `## Evidence\n\n${gate.command}: ${gate.passed ? 'passed' : 'failed'}\n\nCI / Gate: ${ci.conclusion} ${ci.url}`,
              '',
              '## Tickets',
              ...lines,
            ].join('\n'),
            call: agentCall('pr-writer'),
          };
        },
        close: async () => {
          specLog.push('close-merger');
        },
      };
      return merger;
    },
    isMerged: async (branch) => merged.has(branch),
    mergeCommitOf: async (branch) => mergedAt[branch],
    commitOf: async (branch) => commits[branch] ?? headOf(branch),
    pushedHead: async (branch) => pushedAt[branch],
    remoteBranches: async () => [...new Set([...remote, ...pushed])],
    commitsOn: async (branch) => (commitLog[branch] ?? []).join('\n'),
    resetToOrigin: async (branch) => {
      specLog.push(`reset:${branch}`);
    },
    deleteBranch: async (branch) => {
      specLog.push(`delete:${branch}`);
    },
  };
  return {
    sandboxes,
    classified,
    prepared,
    ran,
    pushed,
    events,
    mostOpen: () => mostOpen,
    opened,
    ensured,
    pushedHeads,
    contexts,
  };
};

// A lock nobody else holds.
const freeLock = (): RunLock => ({ acquire: async () => ({ acquired: true, release: () => {} }) });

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
  lock = freeLock(),
  print = () => {},
}: {
  mode?: RunMode;
  variant?: string;
  tracker: Tracker;
  sandboxes: Sandboxes;
  preflight?: Preflight;
  runLog?: { append: (record: RunRecord) => void; path?: string };
  limits?: Parameters<typeof runSandcastle>[0]['limits'];
  lock?: RunLock;
  print?: (line: string) => void;
}) => runSandcastle({ mode, variant, tracker, sandboxes, preflight, runLog, limits, lock, print });

const phaseRecords = (records: RunRecord[], phase?: PhaseRecord['phase']): PhaseRecord[] =>
  records.flatMap((record) =>
    record.kind === 'phase' && (phase === undefined || record.phase === phase) ? [record] : [],
  );

const gateRecords = (records: RunRecord[]) =>
  phaseRecords(records, 'gate').map((record) => ({
    pass: record.pass,
    passed: record.outcome === 'passed',
    implementerIterations: record.implementerIterations,
  }));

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

  it('never picks a spec, even once all its sub-issues are completed, and runs an issue with none', async () => {
    const { tracker } = fakeTracker([
      issue(10, { title: 'Spec: a big change', subIssues: { total: 4, completed: 1 } }),
      issue(11, { subIssues: { total: 2, completed: 2 } }),
      issue(12, { subIssues: { total: 0, completed: 0 } }),
    ]);
    const { sandboxes, ran } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ran, ['feat/12-sandcastle']);
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip'),
      [10, 11].map((n) => ({
        kind: 'skip',
        issue: n,
        reason: 'a spec: its sub-issues are worked as tickets',
      })),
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
      issue(20, {
        closingPrs: [{ number: 90, state: 'OPEN', head: 'fix/20-by-hand', draft: false }],
      }),
      issue(21, {
        closingPrs: [{ number: 91, state: 'OPEN', head: 'feat/21-sandcastle', draft: false }],
      }),
      issue(22, {
        closingPrs: [
          { number: 92, state: 'CLOSED', head: 'feat/22-sandcastle', draft: false },
          { number: 93, state: 'MERGED', head: 'feat/22-first-part', draft: false },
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
        { kind: 'skip', issue: 21, reason: 'its PR #91 is ready for review' },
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
    assert.deepEqual(
      records.filter((record) => record.kind === 'select'),
      [{ kind: 'select', issue: 41, branch: 'fix/41-sandcastle', typeFrom: 'classifier' }],
    );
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
    // The classifier's error is an agent error: no sandbox opens after it.
    assert.deepEqual(ran, []);
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip'),
      [
        {
          kind: 'skip',
          issue: 45,
          reason: 'the type classifier failed: Error: no scripted answer for "No scripted answer"',
        },
      ],
    );
  });

  it('records the type classifier as a phase with its model, effort, tokens and outcome', async () => {
    const { tracker } = fakeTracker([
      issue(41, { title: 'Crash when the cart is empty', labels: ['ready-for-agent'] }),
    ]);
    const { sandboxes } = fakeSandboxes({
      answers: { 'Crash when the cart is empty': 'fix' },
    });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    const classifiers = phaseRecords(records, 'type-classifier');
    assert.equal(classifiers.length, 1);
    const [classifier] = classifiers;
    assert.deepEqual(
      {
        kind: classifier?.kind,
        issue: classifier?.issue,
        branch: classifier?.branch,
        model: classifier?.model,
        effort: classifier?.effort,
        iterations: classifier?.iterations,
        tokens: classifier?.tokens,
        completionSignal: classifier?.completionSignal,
        decision: classifier?.decision,
        outcome: classifier?.outcome,
        detail: classifier?.detail,
      },
      {
        kind: 'phase',
        issue: 41,
        branch: null,
        model: 'fake-type-classifier',
        effort: 'default',
        iterations: 1,
        tokens: [TOKENS],
        completionSignal: null,
        decision: null,
        outcome: 'fix',
        detail: '',
      },
    );
    const started = Date.parse(classifier?.startedAt ?? '');
    const ended = Date.parse(classifier?.endedAt ?? '');
    assert.equal(classifier?.durationMs, ended - started);
  });

  it('records the reason none was chosen as the classifier phase outcome', async () => {
    const { tracker } = fakeTracker([
      issue(42, { title: 'Ship it now', labels: ['ready-for-agent'] }),
    ]);
    const { sandboxes, ran } = fakeSandboxes({ answers: { 'Ship it now': 'feature' } });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ran, []);
    const [classifier] = phaseRecords(records, 'type-classifier');
    assert.equal(classifier?.outcome, 'no-type');
    assert.equal(classifier?.detail, 'answered "feature", not a branch type');
    assert.equal(classifier?.model, 'fake-type-classifier');
  });

  it('records the classifier error as its phase outcome, with the error as its detail', async () => {
    const { tracker } = fakeTracker([
      issue(45, { title: 'No scripted answer', labels: ['ready-for-agent'] }),
    ]);
    const { sandboxes } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    const [classifier] = phaseRecords(records, 'type-classifier');
    assert.equal(classifier?.outcome, 'error');
    assert.equal(classifier?.detail, 'no scripted answer for "No scripted answer"');
    assert.equal(classifier?.model, null);
    assert.equal(classifier?.iterations, 0);
  });

  it('writes no classifier phase when the type comes from a label or a branch', async () => {
    const { tracker } = fakeTracker([
      issue(47, { labels: ['ready-for-agent', 'type:docs'] }),
      issue(48, { labels: ['ready-for-agent'] }),
    ]);
    const { sandboxes, classified, ran } = fakeSandboxes({ remote: ['fix/48-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(classified, []);
    assert.deepEqual(ran, ['docs/47-sandcastle', 'fix/48-sandcastle']);
    assert.deepEqual(phaseRecords(records, 'type-classifier'), []);
  });

  it("lists the classifier's row in the run summary of the issue it classified", async () => {
    const { tracker, comments } = fakeTracker([
      issue(41, { title: 'Crash when the cart is empty', labels: ['ready-for-agent'] }),
    ]);
    const { sandboxes } = fakeSandboxes({
      answers: { 'Crash when the cart is empty': 'fix' },
    });

    await run({ tracker, sandboxes });

    const body = comments[0]?.body ?? '';
    assert.match(
      body,
      /\| #41 \| type-classifier \| fake-type-classifier \(default\) \| fix \| \d+m \d+s \| 100 \/ 2,000 \/ 300 \/ 50 \| — \|/,
    );
  });
});

describe('manual mode', () => {
  it('runs the chosen issues with the chosen type, whatever the frontier rules say', async () => {
    const { tracker } = fakeTracker([
      issue(50),
      issue(51, {
        labels: ['ready-for-human', 'type:docs'],
        openBlockers: 2,
        assignees: 1,
        closingPrs: [{ number: 95, state: 'OPEN', head: 'fix/51-by-hand', draft: false }],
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
          closingPrs: [{ number: 96, state: 'OPEN', head: 'feat/55-sandcastle', draft: false }],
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
    assert.match(ready[0]?.body ?? '', /^Closes #60\n\n## Summary\n\nWork for #60\./);
    assert.match(
      ready[0]?.body ?? '',
      /## Evidence\n\nturbo run type-check lint test --affected: passed/,
    );
    assert.match(
      ready[0]?.body ?? '',
      /BEGIN_COMMIT_OVERRIDE\nfeat: add dispatch button\nEND_COMMIT_OVERRIDE/,
    );
    assert.deepEqual(outcomeRecords(records).at(-1), {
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
    assert.deepEqual(outcomeRecords(records).at(-1), {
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

  it('fails the run when an issue fails, and an agent error stops the others after their current phase', async () => {
    const { tracker, prs } = fakeTracker([issue(63), issue(64)]);
    const { sandboxes, pushed } = fakeSandboxes({ failing: ['feat/63-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    // 64's iteration in progress finished and was pushed; it then launched no next phase.
    assert.deepEqual(pushed, ['feat/64-sandcastle']);
    assert.deepEqual(
      prs.map((pr) => [pr.head, pr.draft]),
      [['feat/64-sandcastle', true]],
    );
    assert.deepEqual(
      records.filter((record) => record.kind === 'outcome').map((record) => record.outcome),
      ['interrupted', 'interrupted'],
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
      'push',
      'ci:green',
      'pr-body',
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
    assert.deepEqual(outcomeRecords(records).at(-1), {
      kind: 'outcome',
      issue: 91,
      branch: 'feat/91-sandcastle',
      outcome: 'interrupted',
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

  it('a spec ticket is pushed after every iteration, gets no PR of its own, and is merged into its spec branch', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs, ready } = fakeTracker(specAndTickets().slice(0, 2), {}, events);
    const { sandboxes } = fakeSandboxes({ implementerIterations: 2, events });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(events['feat/101-sandcastle'], [
      'implement',
      'push',
      'implement',
      'push',
      'review',
      'gate',
    ]);
    // No PR for the ticket: the only one is its spec's draft.
    assert.deepEqual(
      prs.map((pr) => pr.head),
      ['feat/100-sandcastle'],
    );
    // The spec's only ticket is its last open one, so the spec PR is marked ready.
    assert.deepEqual(
      ready.map((pr) => pr.url),
      ['https://github.test/pull/1'],
    );
    assert.deepEqual(outcomeRecords(records).at(-1), {
      kind: 'outcome',
      issue: 101,
      branch: 'feat/101-sandcastle',
      outcome: 'merged',
      detail: 'feat/100-sandcastle at feat/100-sandcastle@merge-commit-of-101',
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
    assert.match(ready[0]?.body ?? '', /^Closes #94\n\n## Summary/);
    assert.deepEqual(outcomeRecords(records).at(-1), {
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
      'push',
      'ci:green',
      'pr-body',
      'ready',
    ]);
    assert.deepEqual(
      phaseRecords(records, 'gate').map(
        ({ kind, issue, branch, pass, outcome, command, exitCode, implementerIterations }) => ({
          kind,
          issue,
          branch,
          pass,
          outcome,
          command,
          exitCode,
          implementerIterations,
        }),
      ),
      [
        {
          kind: 'phase',
          issue: 70,
          branch: 'feat/70-sandcastle',
          pass: 1,
          outcome: 'passed',
          command: GATE_COMMAND,
          exitCode: 0,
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
      'push',
      'ci:green',
      'pr-body',
      'ready',
    ]);
    assert.deepEqual(gateRecords(records), [
      { pass: 1, passed: false, implementerIterations: 1 },
      { pass: 2, passed: true, implementerIterations: 2 },
    ]);
    assert.match(ready[0]?.body ?? '', /--affected: passed/);
  });

  it('stops the implementer at its iteration cap, leaves the PR a draft with the reason, and fails the run', async () => {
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
    // A failed gate: no CI run and no PR writer, and the PR is not marked ready.
    assert.equal(
      ran.some((event) => event.startsWith('ci:')),
      false,
    );
    assert.equal(ran.includes('pr-body'), false);
    assert.deepEqual(ready, []);
    assert.equal(prs[0]?.draft, true);
    assert.deepEqual(outcomeRecords(records).at(-1), {
      kind: 'outcome',
      issue: 73,
      branch: 'feat/73-sandcastle',
      outcome: 'draft',
      detail: 'https://github.test/pull/1 stays a draft: its gate failed (exit 1)',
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
    ]);
  });
});

const ciRecords = (records: RunRecord[]) =>
  phaseRecords(records, 'ci').map((record) => ({
    pass: record.pass,
    state: record.outcome,
    implementerIterations: record.implementerIterations,
  }));

describe('the CI check', () => {
  it("sends red CI back to the implementer's session, then reviews, gates and checks CI again, and marks the PR ready once CI is green", async () => {
    const events: Record<string, string[]> = {};
    const { tracker, ready, checked } = fakeTracker([issue(110)], {}, events, [], {
      'feat/110-sandcastle': ['red', 'green'],
    });
    const { sandboxes, pushedHeads } = fakeSandboxes({ events });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(events['feat/110-sandcastle'], [
      'implement',
      'push',
      'open-draft',
      'review',
      'gate',
      'push',
      'ci:red',
      'follow-up-ci:Gate: 2 tests failed',
      'push',
      'review',
      'gate',
      'push',
      'ci:green',
      'pr-body',
      'ready',
    ]);
    // CI checked the head each gate pass pushed: the first, then the one after the fix.
    assert.deepEqual(checked, [pushedHeads[1], pushedHeads[3]]);
    assert.deepEqual(ciRecords(records), [
      { pass: 1, state: 'red', implementerIterations: 1 },
      { pass: 2, state: 'green', implementerIterations: 2 },
    ]);
    assert.equal(ready.length, 1);
    assert.match(ready[0]?.body ?? '', /CI \/ Gate: success/);
  });

  it('leaves a PR with a green gate and red CI a draft, with the reason in the run log, and fails the run', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs, ready } = fakeTracker([issue(111)], {}, events, [], {
      'feat/111-sandcastle': ['red'],
    });
    const { sandboxes } = fakeSandboxes({ events });
    const { runLog, records } = memoryRunLog();

    // One iteration: the red CI has no iterations left to be fixed in.
    const result = await run({ tracker, sandboxes, runLog, limits: { implementerIterations: 1 } });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(events['feat/111-sandcastle'], [
      'implement',
      'push',
      'open-draft',
      'review',
      'gate',
      'push',
      'ci:red',
    ]);
    assert.deepEqual(ready, []);
    assert.equal(prs[0]?.draft, true);
    assert.deepEqual(outcomeRecords(records).at(-1), {
      kind: 'outcome',
      issue: 111,
      branch: 'feat/111-sandcastle',
      outcome: 'draft',
      detail: 'https://github.test/pull/1 stays a draft: CI / Gate is red (failure)',
      gatePassed: true,
    });
  });

  it('marks a PR ready only when the review, the gate and CI all hold on the same head', async () => {
    // A failed gate: CI never runs, and the PR stays a draft.
    const gateEvents: Record<string, string[]> = {};
    const gateRun = fakeTracker([issue(112)], {}, gateEvents, [], {
      'feat/112-sandcastle': ['green'],
    });
    const gateSandboxes = fakeSandboxes({
      gates: { 'feat/112-sandcastle': [false] },
      events: gateEvents,
    });
    const gateLog = memoryRunLog();
    await run({
      tracker: gateRun.tracker,
      sandboxes: gateSandboxes.sandboxes,
      runLog: gateLog.runLog,
      limits: { implementerIterations: 1 },
    });
    assert.deepEqual(gateRun.checked, []);
    assert.deepEqual(gateRun.ready, []);
    assert.deepEqual(outcomeRecords(gateLog.records).at(-1), {
      kind: 'outcome',
      issue: 112,
      branch: 'feat/112-sandcastle',
      outcome: 'draft',
      detail: 'https://github.test/pull/1 stays a draft: its gate failed (exit 1)',
      gatePassed: false,
    });

    // CI that gives no result in time: the implementer is not sent back, and the PR stays a draft.
    const ciEvents: Record<string, string[]> = {};
    const ciRun = fakeTracker([issue(113)], {}, ciEvents, [], {
      'feat/113-sandcastle': ['unknown'],
    });
    const ciSandboxes = fakeSandboxes({ events: ciEvents });
    const ciLog = memoryRunLog();
    const result = await run({
      tracker: ciRun.tracker,
      sandboxes: ciSandboxes.sandboxes,
      runLog: ciLog.runLog,
    });
    assert.equal(result.exitCode, 1);
    assert.deepEqual(ciEvents['feat/113-sandcastle'], [
      'implement',
      'push',
      'open-draft',
      'review',
      'gate',
      'push',
      'ci:unknown',
    ]);
    assert.deepEqual(ciRun.ready, []);
    assert.deepEqual(outcomeRecords(ciLog.records).at(-1), {
      kind: 'outcome',
      issue: 113,
      branch: 'feat/113-sandcastle',
      outcome: 'draft',
      detail: 'https://github.test/pull/1 stays a draft: CI / Gate is unknown (no result in time)',
      gatePassed: true,
    });
  });
});

describe('the checks before a PR is marked ready', () => {
  it('leaves a PR a draft, with the reason, when the head moved after CI / Gate passed', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, ready } = fakeTracker([issue(120)], {}, events, [], {
      'feat/120-sandcastle': ['green'],
    });
    const { sandboxes } = fakeSandboxes({ events, headMoves: ['feat/120-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(outcomeRecords(records).at(-1), {
      kind: 'outcome',
      issue: 120,
      branch: 'feat/120-sandcastle',
      outcome: 'draft',
      detail:
        'https://github.test/pull/1 stays a draft: the head moved after CI / Gate checked feat/120-sandcastle@1: the branch is at feat/120-sandcastle@2 locally and at feat/120-sandcastle@1 on origin',
      gatePassed: true,
    });
  });

  it('leaves a PR a draft, with the reason, when the branch never reached origin after CI / Gate checked it', async () => {
    const { tracker, ready } = fakeTracker([issue(121)], {}, {}, [], {
      'feat/121-sandcastle': ['green'],
    });
    const { sandboxes } = fakeSandboxes({ unpushed: ['feat/121-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(outcomeRecords(records).at(-1), {
      kind: 'outcome',
      issue: 121,
      branch: 'feat/121-sandcastle',
      outcome: 'draft',
      detail:
        'https://github.test/pull/1 stays a draft: the head moved after CI / Gate checked feat/121-sandcastle@1: the branch is at feat/121-sandcastle@1 locally and is not on origin',
      gatePassed: true,
    });
  });

  it('marks a standalone PR ready when the local and pushed heads are the head CI checked', async () => {
    const { tracker, ready } = fakeTracker([issue(122)], {}, {}, [], {
      'feat/122-sandcastle': ['green'],
    });
    const { sandboxes } = fakeSandboxes();

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      ['https://github.test/pull/1'],
    );
  });

  it('leaves a standalone PR a draft, naming the closing line, when its body does not close its issue', async () => {
    const { tracker, ready } = fakeTracker([issue(122)], {}, {}, [], {
      'feat/122-sandcastle': ['green'],
    });
    const { sandboxes } = fakeSandboxes({ closingLines: { 'feat/122-sandcastle': '' } });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.equal(
      outcomeRecords(records).at(-1)?.detail,
      'https://github.test/pull/1 stays a draft: the PR body has no "Closes #122" line',
    );
  });

  it('leaves a standalone PR a draft, naming the other issue, when its body closes it as well as its own', async () => {
    const { tracker, ready } = fakeTracker([issue(122)], {}, {}, [], {
      'feat/122-sandcastle': ['green'],
    });
    const { sandboxes } = fakeSandboxes({
      closingLines: { 'feat/122-sandcastle': 'Closes #122\nFixes #7' },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.equal(
      outcomeRecords(records).at(-1)?.detail,
      'https://github.test/pull/1 stays a draft: the PR body closes #7, which is not #122',
    );
  });

  it('marks a standalone PR ready when its body refers to another issue without closing it', async () => {
    const { tracker, ready } = fakeTracker([issue(122)], {}, {}, [], {
      'feat/122-sandcastle': ['green'],
    });
    const { sandboxes } = fakeSandboxes({
      closingLines: { 'feat/122-sandcastle': 'Closes #122\nSee #7' },
    });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      ['https://github.test/pull/1'],
    );
  });

  it('keeps a standalone issue titled with a closing keyword from closing that other issue in its PR', async () => {
    const titled = issue(122, { title: 'Cleanup; Closes #999' });
    const { tracker, ready, prs } = fakeTracker([titled], {}, {}, [], {
      'feat/122-sandcastle': ['green'],
    });
    const { sandboxes } = fakeSandboxes();

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      ['https://github.test/pull/1'],
    );
    assert.doesNotMatch(ready[0]?.body ?? '', /\bclose[sd]?:?\s+#999/i);
    assert.equal(prs.length, 1);
  });

  it('leaves a standalone PR a draft when its body names only a longer number, as #n0 does not close #n', async () => {
    const { tracker, ready } = fakeTracker([issue(122)], {}, {}, [], {
      'feat/122-sandcastle': ['green'],
    });
    const { sandboxes } = fakeSandboxes({
      closingLines: { 'feat/122-sandcastle': 'Closes #1220' },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.match(outcomeRecords(records).at(-1)?.detail ?? '', /has no "Closes #122" line$/);
  });

  it('marks a standalone PR ready when its body closes its issue with Fixes or resolves', async () => {
    for (const line of ['Fixes #122', 'resolves #122', 'CLOSED #122']) {
      const { tracker, ready } = fakeTracker([issue(122)], {}, {}, [], {
        'feat/122-sandcastle': ['green'],
      });
      const { sandboxes } = fakeSandboxes({ closingLines: { 'feat/122-sandcastle': line } });

      const result = await run({ tracker, sandboxes });

      assert.equal(result.exitCode, 0, line);
      assert.deepEqual(
        ready.map((pr) => pr.url),
        ['https://github.test/pull/1'],
        line,
      );
    }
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

// A spec (#100) and its tickets #101 and #102: both open, both ready, neither blocked.
const specAndTickets = (): TrackedIssue[] => [
  issue(100, { title: 'Spec: a big change', subIssues: { total: 2, completed: 0 } }),
  issue(101, { parent: { number: 100, state: 'OPEN' } }),
  issue(102, { parent: { number: 100, state: 'OPEN' } }),
];

const outcomeRecords = (records: RunRecord[]) =>
  records.filter((record) => record.kind === 'outcome');

const mergeGateRecords = (records: RunRecord[]) =>
  phaseRecords(records, 'merge-gate').map((record) => ({
    pass: record.pass,
    passed: record.outcome === 'passed',
    ticket: record.branch,
  }));

describe('spec tickets', () => {
  it('creates and pushes the spec branch from origin/develop, and forks each ticket branch from it', async () => {
    const { tracker } = fakeTracker(specAndTickets());
    const { sandboxes, ensured, opened, prepared } = fakeSandboxes();

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(prepared, [
      ['feat/101-sandcastle', 'feat/100-sandcastle', 'feat/102-sandcastle'],
    ]);
    assert.deepEqual(ensured, ['feat/100-sandcastle']);
    assert.deepEqual(opened, [
      { branch: 'feat/101-sandcastle', base: 'feat/100-sandcastle' },
      { branch: 'feat/102-sandcastle', base: 'feat/100-sandcastle' },
    ]);
  });

  it('merges a ticket into the spec branch, pushes it, closes the ticket at the merge commit, and deletes the ticket branch, with no PR', async () => {
    const specLog: string[] = [];
    const { tracker, prs, closed } = fakeTracker(specAndTickets().slice(0, 2), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(specLog, [
      'merge:feat/101-sandcastle',
      'after-merge:feat/101-sandcastle',
      'push:feat/100-sandcastle',
      'close:#101',
      'spec-gate:feat/100-sandcastle',
      'push:feat/100-sandcastle',
      'spec-pr-body',
      'close-merger',
      'delete:feat/101-sandcastle',
    ]);
    assert.deepEqual(closed, [
      {
        number: 101,
        comment: 'Merged into feat/100-sandcastle at feat/100-sandcastle@merge-commit-of-101.',
      },
    ]);
    // The ticket opens no PR; its first merge opens its spec's draft PR.
    assert.deepEqual(
      prs.map((pr) => pr.head),
      ['feat/100-sandcastle'],
    );
  });

  it('closes a ticket whose branch is already on its spec branch without running an agent, and deletes the branch', async () => {
    const specLog: string[] = [];
    const { tracker, closed } = fakeTracker(specAndTickets().slice(0, 2), {}, {}, specLog);
    const { sandboxes, ran } = fakeSandboxes({
      specLog,
      remote: ['feat/101-sandcastle'],
      alreadyMerged: ['feat/101-sandcastle'],
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, []);
    assert.ok(!specLog.some((step) => step.startsWith('merge:')));
    // With no merge commit to be found, the comment names the spec branch's head.
    assert.deepEqual(closed, [
      { number: 101, comment: 'Merged into feat/100-sandcastle at feat/100-sandcastle@0.' },
    ]);
    assert.ok(specLog.includes('delete:feat/101-sandcastle'));
    assert.deepEqual(
      outcomeRecords(records).map((record) => [record.issue, record.outcome]),
      [[101, 'merged']],
    );
  });

  it('works a ticket whose branch on origin has commits the spec branch lacks, as before', async () => {
    const { tracker, closed } = fakeTracker(specAndTickets().slice(0, 2));
    const { sandboxes, ran } = fakeSandboxes({ remote: ['feat/101-sandcastle'] });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, ['feat/101-sandcastle']);
    assert.equal(closed.length, 1);
    assert.match(
      closed[0]?.comment ?? '',
      /^Merged into feat\/100-sandcastle at feat\/100-sandcastle@merge-commit-of-101\.$/,
    );
  });

  it('closes a ticket whose close failed in an earlier run, without working it again', async () => {
    const specLog: string[] = [];
    const { tracker, closed } = fakeTracker(
      specAndTickets().slice(0, 2),
      {},
      {},
      specLog,
      {},
      {},
      [101],
    );
    const { sandboxes, ran } = fakeSandboxes({ specLog });
    const first = await run({ tracker, sandboxes });
    assert.equal(first.exitCode, 1);
    assert.deepEqual(closed, []);
    assert.ok(specLog.includes('push:feat/100-sandcastle'));
    const worked = ran.length;

    const { runLog, records } = memoryRunLog();
    const second = await run({ tracker, sandboxes, runLog });

    assert.equal(second.exitCode, 0);
    assert.equal(ran.length, worked, 'no agent runs for the reconciled ticket');
    assert.deepEqual(closed, [
      {
        number: 101,
        comment: 'Merged into feat/100-sandcastle at feat/100-sandcastle@merge-commit-of-101.',
      },
    ]);
    assert.ok(specLog.includes('delete:feat/101-sandcastle'));
    assert.deepEqual(
      outcomeRecords(records).map((record) => [record.issue, record.outcome]),
      [[101, 'merged']],
    );
  });

  it('unblocks a dependent of a ticket reconciled on the next run', async () => {
    const specLog: string[] = [];
    const { tracker, closed } = graphTracker(specAndTickets(), { 102: [101] }, [101]);
    const { sandboxes } = fakeSandboxes({ specLog });
    await run({ tracker, sandboxes });
    assert.deepEqual(closed, []);
    assert.ok(!specLog.includes('merge:feat/102-sandcastle'));

    const { runLog, records } = memoryRunLog();
    const result = await run({ tracker, sandboxes, runLog, limits: { cycles: 2 } });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      outcomeRecords(records).map((record) => [record.issue, record.outcome]),
      [
        [101, 'merged'],
        [102, 'merged'],
      ],
    );
    assert.ok(specLog.includes('merge:feat/102-sandcastle'));
  });

  it('runs the after-merge gate before closing the ticket, and sends a failure back to the merger as a follow-up', async () => {
    const specLog: string[] = [];
    const { tracker, closed } = fakeTracker(specAndTickets().slice(0, 2), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({
      specLog,
      afterMergeGates: { 'feat/101-sandcastle': [false, true] },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(specLog, [
      'merge:feat/101-sandcastle',
      'after-merge:feat/101-sandcastle',
      'merge-follow-up:feat/101-sandcastle',
      'after-merge:feat/101-sandcastle',
      'push:feat/100-sandcastle',
      'close:#101',
      'spec-gate:feat/100-sandcastle',
      'push:feat/100-sandcastle',
      'spec-pr-body',
      'close-merger',
      'delete:feat/101-sandcastle',
    ]);
    assert.equal(closed.length, 1);
    assert.deepEqual(mergeGateRecords(records), [
      { pass: 1, passed: false, ticket: 'feat/101-sandcastle' },
      { pass: 2, passed: true, ticket: 'feat/101-sandcastle' },
    ]);
  });

  it("leaves the ticket open when the after-merge gate still fails at the merger's cap, and resets the spec branch", async () => {
    const specLog: string[] = [];
    const { tracker, closed } = fakeTracker(specAndTickets().slice(0, 2), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({
      specLog,
      afterMergeGates: { 'feat/101-sandcastle': [false] },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog, limits: { mergerIterations: 2 } });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(specLog, [
      'merge:feat/101-sandcastle',
      'after-merge:feat/101-sandcastle',
      'merge-follow-up:feat/101-sandcastle',
      'after-merge:feat/101-sandcastle',
      'close-merger',
      'reset:feat/100-sandcastle',
    ]);
    assert.deepEqual(closed, []);
    assert.deepEqual(outcomeRecords(records).at(-1), {
      kind: 'outcome',
      issue: 101,
      branch: 'feat/101-sandcastle',
      outcome: 'failed',
      detail:
        "merge into feat/100-sandcastle failed: the after-merge gate still failed (exit 1) at the merger's cap of 2 iterations",
      gatePassed: true,
    });
  });

  it('leaves a ticket open when its merge fails, with the reason in the run log', async () => {
    const specLog: string[] = [];
    const { tracker, closed } = fakeTracker(specAndTickets().slice(0, 2), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog, mergeFailing: ['feat/101-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(specLog, [
      'merge:feat/101-sandcastle',
      'close-merger',
      'reset:feat/100-sandcastle',
    ]);
    assert.deepEqual(closed, []);
    assert.deepEqual(outcomeRecords(records).at(-1), {
      kind: 'outcome',
      issue: 101,
      branch: 'feat/101-sandcastle',
      outcome: 'failed',
      detail:
        'merge into feat/100-sandcastle failed: the merger did not merge feat/101-sandcastle into feat/100-sandcastle',
      gatePassed: true,
    });
  });

  it('does not merge a ticket whose own gate failed, and leaves it open', async () => {
    const specLog: string[] = [];
    const { tracker, closed } = fakeTracker(specAndTickets().slice(0, 2), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog, gates: { 'feat/101-sandcastle': [false] } });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(specLog, []);
    assert.deepEqual(closed, []);
    assert.deepEqual(outcomeRecords(records).at(-1), {
      kind: 'outcome',
      issue: 101,
      branch: 'feat/101-sandcastle',
      outcome: 'failed',
      detail: 'its gate failed (exit 1), so it was not merged into feat/100-sandcastle',
      gatePassed: false,
    });
  });

  it("merges a spec's tickets one at a time, each into the spec branch the one before left", async () => {
    const specLog: string[] = [];
    const { tracker, closed } = fakeTracker(specAndTickets(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog });

    await run({ tracker, sandboxes });

    assert.deepEqual(specLog, [
      'merge:feat/101-sandcastle',
      'after-merge:feat/101-sandcastle',
      'push:feat/100-sandcastle',
      'close:#101',
      'close-merger',
      'delete:feat/101-sandcastle',
      'merge:feat/102-sandcastle',
      'after-merge:feat/102-sandcastle',
      'push:feat/100-sandcastle',
      'close:#102',
      'spec-gate:feat/100-sandcastle',
      'push:feat/100-sandcastle',
      'spec-pr-body',
      'close-merger',
      'delete:feat/102-sandcastle',
    ]);
    assert.deepEqual(
      closed.map((close) => close.number),
      [101, 102],
    );
  });

  it('makes a dependent ticket eligible once its blocker is closed this way, with no human merge', async () => {
    const first = fakeTracker([
      issue(100, { subIssues: { total: 2, completed: 0 } }),
      issue(101, { parent: { number: 100, state: 'OPEN' } }),
      issue(102, { parent: { number: 100, state: 'OPEN' }, openBlockers: 1 }),
    ]);
    const firstRun = fakeSandboxes();
    const firstLog = memoryRunLog();

    await run({ tracker: first.tracker, sandboxes: firstRun.sandboxes, runLog: firstLog.runLog });

    assert.deepEqual(firstRun.ran, ['feat/101-sandcastle']);
    assert.deepEqual(
      firstLog.records.filter((record) => record.kind === 'skip' && record.issue === 102),
      [{ kind: 'skip', issue: 102, reason: 'blocked by 1 open issue' }],
    );
    assert.deepEqual(
      first.closed.map((close) => close.number),
      [101],
    );

    // #101 is closed now, so #102 has no open blocker.
    const next = fakeTracker([
      issue(100, { subIssues: { total: 2, completed: 1 } }),
      issue(102, { parent: { number: 100, state: 'OPEN' }, openBlockers: 0 }),
    ]);
    const nextRun = fakeSandboxes();

    await run({ tracker: next.tracker, sandboxes: nextRun.sandboxes });

    assert.deepEqual(nextRun.ran, ['feat/102-sandcastle']);
  });

  it('skips a ticket whose spec is not opened by a maintainer or one of the repo bots', async () => {
    const { tracker } = fakeTracker([
      issue(100, {
        author: { login: 'stranger', isBot: false, association: 'NONE' },
        subIssues: { total: 1, completed: 0 },
      }),
      issue(101, { parent: { number: 100, state: 'OPEN' } }),
    ]);
    const { sandboxes, ran, ensured } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ran, []);
    assert.deepEqual(ensured, []);
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip' && record.issue === 101),
      [
        {
          kind: 'skip',
          issue: 101,
          reason: "its spec #100 is not opened by a maintainer or one of the repo's bots",
        },
      ],
    );
  });

  it('treats a ticket whose parent is closed as an ordinary issue, with its own PR', async () => {
    const { tracker, prs } = fakeTracker([
      issue(101, { parent: { number: 100, state: 'CLOSED' } }),
    ]);
    const { sandboxes, ran, ensured } = fakeSandboxes();

    await run({ tracker, sandboxes });

    assert.deepEqual(ran, ['feat/101-sandcastle']);
    assert.deepEqual(ensured, []);
    assert.equal(prs.length, 1);
    assert.equal(prs[0]?.base, 'develop');
  });

  it('skips a spec ticket in a variant run, which opens PRs and a spec ticket has none', async () => {
    const { tracker } = fakeTracker(specAndTickets().slice(1, 2));
    const { sandboxes, ran } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({
      mode: { kind: 'manual', issues: [101], type: 'feat' },
      variant: 'v2',
      tracker,
      sandboxes,
      runLog,
    });

    assert.deepEqual(ran, []);
    assert.deepEqual(records, [
      {
        kind: 'skip',
        issue: 101,
        reason: 'a variant run opens PRs, and a spec ticket has no PR',
      },
    ]);
  });
});

describe('the spec PR', () => {
  // Spec #100 with tickets #101 and #102; #102 is blocked, so only #101 merges in the run.
  const oneMergeable = (): TrackedIssue[] => [
    issue(100, { title: 'Spec: a big change', subIssues: { total: 2, completed: 0 } }),
    issue(101, { parent: { number: 100, state: 'OPEN' } }),
    issue(102, { parent: { number: 100, state: 'OPEN' }, openBlockers: 1 }),
  ];

  it('opens one draft PR from the spec branch to develop on the first merged ticket, its body starting with Closes #<spec>, listing its tickets', async () => {
    const { tracker, prs, bodies } = fakeTracker(oneMergeable());
    const { sandboxes } = fakeSandboxes();

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.equal(prs.length, 1);
    const [pr] = prs;
    assert.equal(pr?.head, 'feat/100-sandcastle');
    assert.equal(pr?.base, 'develop');
    assert.equal(pr?.draft, true);
    assert.equal(decidePrTitle({ title: pr?.title ?? '', body: pr?.body ?? '' }).ok, true);
    assert.ok(pr?.title.includes('Spec: a big change'));
    assert.match(pr?.body ?? '', /^Closes #100\n/);
    assert.ok(pr?.body.includes('- [x] #101 Issue 101: closed'));
    assert.ok(pr?.body.includes('- [ ] #102 Issue 102: open'));
    assert.deepEqual(bodies, []);
  });

  it("updates the PR body's ticket list after each later merge, and never opens a second PR", async () => {
    const { tracker, prs, bodies } = fakeTracker(specAndTickets());
    const { sandboxes } = fakeSandboxes();

    await run({ tracker, sandboxes });

    assert.equal(prs.length, 1);
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0]?.url, 'https://github.test/pull/1');
    assert.ok(bodies[0]?.body.startsWith('Closes #100\n'));
    assert.ok(bodies[0]?.body.includes('- [x] #101 Issue 101: closed'));
    assert.ok(bodies[0]?.body.includes('- [x] #102 Issue 102: closed'));
  });

  it('re-running updates the open spec PR and opens no second one', async () => {
    const { tracker, prs, bodies } = fakeTracker(specAndTickets(), {
      'feat/100-sandcastle': 'https://github.test/pull/7',
    });
    const { sandboxes } = fakeSandboxes();

    await run({ tracker, sandboxes });

    assert.deepEqual(prs, []);
    assert.deepEqual(
      bodies.map((update) => update.url),
      ['https://github.test/pull/7', 'https://github.test/pull/7'],
    );
  });

  it('a failed PR write leaves the ticket merged and closed, and fails the run with the reason', async () => {
    const { tracker, closed } = fakeTracker(oneMergeable());
    const failing: Tracker = {
      ...tracker,
      openPr: async () => {
        throw new Error('gh: rate limited');
      },
    };
    const { sandboxes } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker: failing, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(
      closed.map((close) => close.number),
      [101],
    );
    assert.deepEqual(records.filter((record) => record.kind === 'spec-pr').at(-1), {
      kind: 'spec-pr',
      spec: 100,
      branch: 'feat/100-sandcastle',
      action: 'failed',
      detail: 'gh: rate limited',
    });
  });

  it('opens no spec PR while none of its tickets has merged', async () => {
    const { tracker, prs, bodies } = fakeTracker(oneMergeable());
    const { sandboxes } = fakeSandboxes({ mergeFailing: ['feat/101-sandcastle'] });

    await run({ tracker, sandboxes });

    assert.deepEqual(prs, []);
    assert.deepEqual(bodies, []);
  });
});

// The spec finish's run records: one per spec the run tried to finish.
const finishRecords = (records: RunRecord[]) =>
  records.flatMap((record) => (record.kind === 'spec-finish' ? [record] : []));

describe('finishing a spec', () => {
  // The URLs of the PRs the run marked ready.
  const finished = (ready: { url: string; body: string }[]) => ready.map((pr) => pr.url);
  // Spec #100 with tickets #101 and #102; #102 is blocked, so only #101 merges in the run.
  const oneMergeable = (): TrackedIssue[] => [
    issue(100, { title: 'Spec: a big change', subIssues: { total: 2, completed: 0 } }),
    issue(101, { parent: { number: 100, state: 'OPEN' } }),
    issue(102, { parent: { number: 100, state: 'OPEN' }, openBlockers: 1 }),
  ];

  it('marks the spec PR ready once every ticket is closed, its spec gate passes and CI / Gate is green on the same head', async () => {
    const specLog: string[] = [];
    const { tracker, ready, prs } = fakeTracker(specAndTickets(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(finished(ready), ['https://github.test/pull/1']);
    assert.equal(prs[0]?.draft, true);
    // The spec gate and CI run after the last merge, and the writer's body goes last.
    assert.deepEqual(specLog.slice(specLog.indexOf('close:#102')), [
      'close:#102',
      'spec-gate:feat/100-sandcastle',
      'push:feat/100-sandcastle',
      'spec-pr-body',
      'close-merger',
      'delete:feat/102-sandcastle',
    ]);
    assert.deepEqual(
      phaseRecords(records, 'spec-gate').map((record) => [record.pass, record.outcome]),
      [[1, 'passed']],
    );
    assert.deepEqual(
      phaseRecords(records, 'ci').map((record) => [record.outcome, record.head]),
      [['green', 'feat/100-sandcastle@merge-commit-of-102']],
    );
    assert.deepEqual(
      phaseRecords(records, 'pr-writer').map((record) => record.decision?.action),
      ['hand-over'],
    );
    assert.deepEqual(
      finishRecords(records).map((record) => record.action),
      ['ready'],
    );
  });

  it('writes the ready body from the spec gate, CI and every ticket with its merge commit, and keeps the policy block', async () => {
    const { tracker, ready, prs } = fakeTracker(specAndTickets());
    const { sandboxes } = fakeSandboxes();

    await run({ tracker, sandboxes });

    const body = ready[0]?.body ?? '';
    assert.ok(body.startsWith('Closes #100\n'));
    assert.ok(body.includes('- #101: feat/100-sandcastle@merge-commit-of-101'));
    assert.ok(body.includes('- #102: feat/100-sandcastle@merge-commit-of-102'));
    assert.ok(body.includes('CI / Gate: success https://github.test/runs/1'));
    assert.equal(decidePrTitle({ title: prs[0]?.title ?? '', body }).ok, true);
  });

  it("sends a red spec gate to the merger's session as a follow-up, then runs the gate and CI again and marks the PR ready", async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(specAndTickets(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({
      specLog,
      specGates: { 'feat/100-sandcastle': [false, true] },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(finished(ready), ['https://github.test/pull/1']);
    const gate = specLog.filter((step) => step.startsWith('spec-'));
    assert.deepEqual(gate, [
      'spec-gate:feat/100-sandcastle',
      'spec-follow-up:feat/100-sandcastle:1',
      'spec-gate:feat/100-sandcastle',
      'spec-pr-body',
    ]);
    assert.deepEqual(
      phaseRecords(records, 'spec-gate').map((record) => [record.pass, record.outcome]),
      [
        [1, 'failed'],
        [2, 'passed'],
      ],
    );
    assert.deepEqual(phaseRecords(records, 'merger').at(-1)?.decision?.action, 'resume');
    assert.deepEqual(
      finishRecords(records).map((record) => record.action),
      ['ready'],
    );
  });

  it('sends red CI on the spec PR head to the merger as a follow-up, pushes the fix, and marks the PR ready once CI is green', async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(specAndTickets(), {}, {}, specLog, {
      'feat/100-sandcastle': ['red', 'green'],
    });
    const { sandboxes } = fakeSandboxes({ specLog });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(finished(ready), ['https://github.test/pull/1']);
    assert.ok(specLog.includes('spec-follow-up-ci:feat/100-sandcastle:red'));
    const followUp = specLog.indexOf('spec-follow-up-ci:feat/100-sandcastle:red');
    assert.deepEqual(specLog.slice(followUp + 1, followUp + 3), [
      'push:feat/100-sandcastle',
      'spec-gate:feat/100-sandcastle',
    ]);
    assert.equal(specLog.at(-1), 'delete:feat/102-sandcastle');
  });

  it("leaves the spec PR a draft, with the reason in the run log, when red CI is still red at the merger's cap", async () => {
    const { tracker, ready, prs } = fakeTracker(specAndTickets(), {}, {}, [], {
      'feat/100-sandcastle': ['red'],
    });
    const { sandboxes } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.equal(prs[0]?.draft, true);
    assert.deepEqual(finishRecords(records).at(-1), {
      kind: 'spec-finish',
      spec: 100,
      branch: 'feat/100-sandcastle',
      action: 'draft',
      detail: 'CI / Gate is red (failure)',
    });
  });

  it("leaves the spec PR a draft when the spec gate still fails at the merger's cap", async () => {
    const { tracker, ready } = fakeTracker(specAndTickets());
    const { sandboxes } = fakeSandboxes({
      specGates: { 'feat/100-sandcastle': [false] },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.action, record.detail]),
      [['draft', 'its spec gate failed (exit 1)']],
    );
  });

  it('does not finish a spec while one of its tickets is still open', async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(oneMergeable(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog });

    await run({ tracker, sandboxes });

    assert.deepEqual(ready, []);
    assert.equal(
      specLog.some((step) => step.startsWith('spec-')),
      false,
    );
  });

  it('leaves the spec PR a draft, with the reason, when its head moved after CI / Gate passed', async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(specAndTickets(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog, headMoves: ['feat/100-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.action, record.detail]),
      [
        [
          'draft',
          'the head moved after CI / Gate checked feat/100-sandcastle@merge-commit-of-102: the branch is at feat/100-sandcastle@moved-after-ci locally and at feat/100-sandcastle@merge-commit-of-102 on origin',
        ],
      ],
    );
  });

  it('leaves the spec PR a draft, naming the ticket its body does not list', async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(specAndTickets(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog, specBodyOmits: ['#101'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.action, record.detail]),
      [['draft', 'the spec PR body does not name #101 and its merge commit']],
    );
  });

  it('leaves the spec PR a draft, naming the merge commit of a ticket its body does not give', async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(specAndTickets(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog, specBodyOmits: ['sha:102'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.action, record.detail]),
      [['draft', 'the spec PR body does not name the merge commit of #102']],
    );
  });

  it('leaves the spec PR a draft, naming the closing line, when its body does not close the spec', async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(specAndTickets(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({
      specLog,
      closingLines: { 'feat/100-sandcastle': '' },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.action, record.detail]),
      [['draft', 'the spec PR body has no "Closes #100" line']],
    );
  });

  it('leaves the spec PR a draft, naming the other issue, when its body closes it as well as the spec', async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(specAndTickets(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({
      specLog,
      closingLines: { 'feat/100-sandcastle': 'Closes #100\nCloses #999' },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.action, record.detail]),
      [['draft', 'the spec PR body closes #999, which is not #100']],
    );
  });

  it('lists a ticket titled with a closing keyword in the spec PR without closing that issue', async () => {
    const specLog: string[] = [];
    const tickets: TrackedIssue[] = [
      issue(100, { title: 'Spec: a big change', subIssues: { total: 2, completed: 0 } }),
      issue(101, {
        title: 'Cleanup; Closes #999',
        parent: { number: 100, state: 'OPEN' },
      }),
      issue(102, { parent: { number: 100, state: 'OPEN' } }),
    ];
    const { tracker, ready, prs } = fakeTracker(tickets, {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      ['https://github.test/pull/1'],
    );
    assert.ok(prs[0]?.body.includes('- [x] #101 Cleanup; Closes \\#999: closed'));
    assert.doesNotMatch(ready[0]?.body ?? '', /\bclose[sd]?:?\s+#999/i);
  });

  it('leaves the spec PR a draft when its body closes a longer number than the spec', async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(specAndTickets(), {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({
      specLog,
      closingLines: { 'feat/100-sandcastle': 'Closes #1000' },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.action, record.detail]),
      [['draft', 'the spec PR body has no "Closes #100" line']],
    );
  });

  it('marks the spec PR ready when its body closes the spec with Fixes or resolves', async () => {
    for (const line of ['Fixes #100', 'resolves #100']) {
      const specLog: string[] = [];
      const { tracker, ready } = fakeTracker(specAndTickets(), {}, {}, specLog);
      const { sandboxes } = fakeSandboxes({
        specLog,
        closingLines: { 'feat/100-sandcastle': line },
      });

      const result = await run({ tracker, sandboxes });

      assert.equal(result.exitCode, 0, line);
      assert.deepEqual(
        ready.map((pr) => pr.url),
        ['https://github.test/pull/1'],
        line,
      );
    }
  });

  it('marks the spec PR ready when a ticket closed by hand has no closing comment and its body names only its number', async () => {
    const specLog: string[] = [];
    const issues = [
      ...specAndTickets(),
      issue(103, {
        state: 'CLOSED',
        labels: [],
        parent: { number: 100, state: 'OPEN' },
      }),
    ];
    const { tracker, ready } = fakeTracker(issues, {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      ['https://github.test/pull/1'],
    );
    assert.deepEqual(
      finishRecords(records).map((record) => record.action),
      ['ready'],
    );
  });

  it('keeps the spec PR a draft, naming the ticket, when a ticket with no closing comment is missing from the body', async () => {
    const specLog: string[] = [];
    const issues = [
      ...specAndTickets(),
      issue(103, {
        state: 'CLOSED',
        labels: [],
        parent: { number: 100, state: 'OPEN' },
      }),
    ];
    const { tracker, ready } = fakeTracker(issues, {}, {}, specLog);
    const { sandboxes } = fakeSandboxes({ specLog, specBodyOmits: ['#103'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.action, record.detail]),
      [['draft', 'the spec PR body does not name #103']],
    );
  });

  it("takes a ticket's merge commit from its closing comment, even for a ticket an earlier run closed", async () => {
    const specLog: string[] = [];
    const issues = [
      ...specAndTickets(),
      issue(103, {
        state: 'CLOSED',
        labels: [],
        parent: { number: 100, state: 'OPEN' },
      }),
    ];
    const { tracker, ready, prs } = fakeTracker(
      issues,
      {},
      {},
      specLog,
      {},
      {
        issueComments: { 103: ['Merged into feat/100-sandcastle at 0123abc.'] },
      },
    );
    const { sandboxes } = fakeSandboxes({ specLog });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(finished(ready), ['https://github.test/pull/1']);
    assert.equal(prs[0]?.draft, true);
    assert.ok(ready[0]?.body.includes('- #103: 0123abc'));
  });
});

describe('finishing a spec in any run', () => {
  const SPEC_BRANCH = 'feat/100-sandcastle';
  const DRAFT_URL = 'https://github.test/pull/50';
  // Tickets #101 and #102 closed by an earlier run, each with the closing comment that run wrote.
  const CLOSED_EARLIER = {
    issueComments: {
      101: [`Merged into ${SPEC_BRANCH} at 1111111.`],
      102: [`Merged into ${SPEC_BRANCH} at 2222222.`],
    },
  };
  // Spec #100 whose tickets #101 and #102 are both closed already, so no ticket is merged here.
  const allClosed = (overrides: Partial<TrackedIssue> = {}): TrackedIssue[] => [
    issue(100, {
      title: 'Spec: a big change',
      subIssues: { total: 2, completed: 2 },
      ...overrides,
    }),
    issue(101, { parent: { number: 100, state: 'OPEN' }, state: 'CLOSED' }),
    issue(102, { parent: { number: 100, state: 'OPEN' }, state: 'CLOSED' }),
  ];
  // The spec's own PR, which its body's `Closes #100` links to.
  const specPr = (draft: boolean): ClosingPr => ({
    number: 50,
    state: 'OPEN',
    head: SPEC_BRANCH,
    draft,
  });

  it('a frontier run finishes a spec whose tickets are all closed and whose PR is a draft, merging nothing', async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(
      allClosed({ closingPrs: [specPr(true)] }),
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      specLog,
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes, ran } = fakeSandboxes({ remote: [SPEC_BRANCH], specLog });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, []);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      [DRAFT_URL],
    );
    assert.equal(
      specLog.some((step) => step.startsWith('merge:')),
      false,
    );
    assert.deepEqual(
      finishRecords(records).map((record) => record.action),
      ['ready'],
    );
  });

  it('a frontier run opens the PR of a spec whose tickets are all closed and that has none, then finishes it', async () => {
    const { tracker, ready, prs } = fakeTracker(allClosed(), {}, {}, [], {}, CLOSED_EARLIER);
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.equal(prs.length, 1);
    assert.equal(prs[0]?.head, SPEC_BRANCH);
    assert.equal(prs[0]?.draft, true);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      ['https://github.test/pull/1'],
    );
    assert.deepEqual(
      finishRecords(records).map((record) => record.action),
      ['ready'],
    );
  });

  it("a later-run finish whose spec gate fails once starts the merger's session with the fix, passes on the next gate, and marks the PR ready", async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(
      allClosed({ closingPrs: [specPr(true)] }),
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      specLog,
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes, ran } = fakeSandboxes({
      remote: [SPEC_BRANCH],
      specLog,
      specGates: { [SPEC_BRANCH]: [false, true] },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, []);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      [DRAFT_URL],
    );
    assert.deepEqual(
      specLog.filter((step) => step.startsWith('spec-') || step.startsWith('merger-session')),
      [
        'spec-gate:feat/100-sandcastle',
        `merger-session:${SPEC_BRANCH}`,
        'spec-follow-up:feat/100-sandcastle:1',
        'spec-gate:feat/100-sandcastle',
        'spec-pr-body',
      ],
    );
    assert.deepEqual(
      finishRecords(records).map((record) => record.action),
      ['ready'],
    );
  });

  it("a later-run finish whose CI is red starts the merger's session with the fix, pushes it, and marks the PR ready once CI is green", async () => {
    const specLog: string[] = [];
    const { tracker, ready } = fakeTracker(
      allClosed({ closingPrs: [specPr(true)] }),
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      specLog,
      { [SPEC_BRANCH]: ['red', 'green'] },
      CLOSED_EARLIER,
    );
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH], specLog });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      [DRAFT_URL],
    );
    const followUp = specLog.indexOf(`spec-follow-up-ci:${SPEC_BRANCH}:red`);
    assert.ok(followUp > 0);
    assert.equal(specLog[followUp - 1], `merger-session:${SPEC_BRANCH}`);
    assert.deepEqual(specLog.slice(followUp + 1, followUp + 3), [
      'push:feat/100-sandcastle',
      'spec-gate:feat/100-sandcastle',
    ]);
  });

  it('a frontier run does not run a spec whose PR is ready for review again, and says why', async () => {
    const specLog: string[] = [];
    const { tracker, ready, prs } = fakeTracker(
      allClosed({ closingPrs: [specPr(false)] }),
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      specLog,
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH], specLog });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ready, []);
    assert.deepEqual(prs, []);
    assert.equal(
      specLog.some((step) => step.startsWith('spec-') || step.startsWith('merge')),
      false,
    );
    assert.deepEqual(
      records.filter(
        (record) =>
          record.kind === 'skip' && record.issue === 100 && !record.reason.startsWith('a spec'),
      ),
      [
        {
          kind: 'skip',
          issue: 100,
          reason: 'its spec PR #50 is ready for review',
        },
      ],
    );
  });

  it('a frontier run does not finish a spec while one of its tickets is still open', async () => {
    const specLog: string[] = [];
    const issues = allClosed({ closingPrs: [specPr(true)] });
    // #102 stays open and blocked, so the run does not merge it.
    const openTicket = issues.map((candidate) =>
      candidate.number === 102
        ? { ...candidate, state: 'OPEN' as const, openBlockers: 1 }
        : candidate,
    );
    const { tracker, ready } = fakeTracker(openTicket, { [SPEC_BRANCH]: DRAFT_URL }, {}, specLog);
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH], specLog });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ready, []);
    assert.equal(
      specLog.some((step) => step.startsWith('spec-')),
      false,
    );
    assert.deepEqual(finishRecords(records), []);
  });

  it('a frontier run skips an all-closed spec with no branch on origin, since no ticket of it was merged', async () => {
    const { tracker, prs } = fakeTracker(allClosed(), {}, {}, [], {}, CLOSED_EARLIER);
    const { sandboxes } = fakeSandboxes({ remote: [] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(prs, []);
    assert.deepEqual(
      records.filter(
        (record) =>
          record.kind === 'skip' && record.issue === 100 && !record.reason.startsWith('a spec'),
      ),
      [
        {
          kind: 'skip',
          issue: 100,
          reason: 'no spec branch on origin: none of its tickets was merged',
        },
      ],
    );
  });

  it('a manual run naming the spec finishes it, with no issue worked', async () => {
    const { tracker, ready } = fakeTracker(
      allClosed({ closingPrs: [specPr(true)] }),
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      [],
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes, ran } = fakeSandboxes({ remote: [SPEC_BRANCH] });
    const { runLog, records } = memoryRunLog();

    const result = await run({
      tracker,
      sandboxes,
      runLog,
      mode: { kind: 'manual', issues: [100], type: 'feat' },
    });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, []);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      [DRAFT_URL],
    );
    assert.deepEqual(
      finishRecords(records).map((record) => record.action),
      ['ready'],
    );
  });

  it('a manual run naming a spec with an open ticket skips it instead of working it as an issue', async () => {
    const specLog: string[] = [];
    // #101 is closed; #102 is open, so the spec is not finished, and no sandbox opens for it.
    const { tracker, ready } = fakeTracker(
      [
        issue(100, { title: 'Spec: a big change', subIssues: { total: 2, completed: 1 } }),
        issue(101, { parent: { number: 100, state: 'OPEN' }, state: 'CLOSED' }),
        issue(102, { parent: { number: 100, state: 'OPEN' }, openBlockers: 1 }),
      ],
      {},
      {},
      specLog,
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes, ran } = fakeSandboxes({ remote: [] });
    const { runLog, records } = memoryRunLog();

    const result = await run({
      tracker,
      sandboxes,
      runLog,
      mode: { kind: 'manual', issues: [100], type: 'feat' },
    });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, []);
    assert.deepEqual(ready, []);
    assert.equal(
      specLog.some((step) => step.startsWith('spec-') || step.startsWith('merge')),
      false,
    );
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip' && record.issue === 100),
      [{ kind: 'skip', issue: 100, reason: '1 ticket still open' }],
    );
  });

  it('logs a failed finish as spec-finish and fails the run, without throwing', async () => {
    const { tracker, ready } = fakeTracker(
      allClosed({ closingPrs: [specPr(true)] }),
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      [],
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes: working } = fakeSandboxes({ remote: [SPEC_BRANCH] });
    const sandboxes = {
      ...working,
      openSpec: async () => {
        throw new Error('no worktree for the spec branch');
      },
    };
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.action, record.detail]),
      [['failed', 'no worktree for the spec branch']],
    );
  });

  it('summarises a spec a later run finishes, posting one summary on its PR with the finish and its phases', async () => {
    const { tracker, comments } = fakeTracker(
      allClosed({ closingPrs: [specPr(true)] }),
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      [],
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      comments.map((comment) => comment.url),
      [DRAFT_URL],
    );
    const body = comments[0]?.body ?? '';
    assert.match(body, /- #100: ready \(https:\/\/github\.test\/pull\/50\)/);
    assert.match(body, /\| #100 \| spec-gate/);
    assert.match(body, /\| #100 \| pr-writer \|/);
    assert.deepEqual(
      records.filter((record) => record.kind === 'pr-summary'),
      [{ kind: 'pr-summary', pr: DRAFT_URL, action: 'posted', detail: DRAFT_URL }],
    );
  });

  it('posts one summary per PR when a run merges a ticket and also finishes another spec, each with its own rows', async () => {
    const OTHER_URL = 'https://github.test/pull/60';
    const { tracker, comments } = fakeTracker(
      [
        issue(100, { title: 'Spec: a big change', subIssues: { total: 2, completed: 0 } }),
        issue(101, { parent: { number: 100, state: 'OPEN' } }),
        issue(102, { parent: { number: 100, state: 'OPEN' }, openBlockers: 1 }),
        issue(200, {
          title: 'Spec: another change',
          subIssues: { total: 1, completed: 1 },
          closingPrs: [{ number: 60, state: 'OPEN', head: 'feat/200-sandcastle', draft: true }],
        }),
        issue(201, { parent: { number: 200, state: 'OPEN' }, state: 'CLOSED' }),
      ],
      { 'feat/200-sandcastle': OTHER_URL },
      {},
      [],
      {},
      { issueComments: { 201: ['Merged into feat/200-sandcastle at 3333333.'] } },
    );
    const { sandboxes } = fakeSandboxes({ remote: ['feat/200-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      comments.map((comment) => comment.url),
      ['https://github.test/pull/1', OTHER_URL],
    );
    const [ticketsPr, otherSpecPr] = comments.map((comment) => comment.body);
    assert.match(ticketsPr ?? '', /- #101: merged/);
    assert.doesNotMatch(ticketsPr ?? '', /#200/);
    assert.match(otherSpecPr ?? '', /- #200: ready \(/);
    assert.match(otherSpecPr ?? '', /\| #200 \| spec-gate/);
    assert.doesNotMatch(otherSpecPr ?? '', /#101/);
    assert.equal(
      records.filter((record) => record.kind === 'pr-summary' && record.action === 'posted').length,
      2,
    );
  });

  it('counts a later-run finish that leaves its spec PR a draft as a failed run of the spec, and hands it over at the configured number', async () => {
    const earlierFailure = (id: string) =>
      runSummary([{ number: 100, outcome: 'failed', detail: 'an earlier failure', phases: [] }], {
        id,
      });
    const { tracker, comments, handed, ready } = fakeTracker(
      allClosed({ closingPrs: [specPr(true)] }),
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      [],
      {},
      {
        ...CLOSED_EARLIER,
        comments: { [DRAFT_URL]: [earlierFailure('earlier-a'), earlierFailure('earlier-b')] },
      },
    );
    const { sandboxes } = fakeSandboxes({
      remote: [SPEC_BRANCH],
      specGates: { [SPEC_BRANCH]: [false] },
    });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.match(comments.at(-1)?.body ?? '', /- #100: draft \(its spec gate failed \(exit 1\)\)/);
    assert.deepEqual(
      handed.map((hand) => hand.number),
      [100],
    );
  });
});

describe('the guards on finishing a spec', () => {
  const SPEC_BRANCH = 'feat/100-sandcastle';
  const DRAFT_URL = 'https://github.test/pull/50';
  // Tickets #101 and #102 closed by an earlier run, each with the closing comment that run wrote.
  const CLOSED_EARLIER = {
    issueComments: {
      101: [`Merged into ${SPEC_BRANCH} at 1111111.`],
      102: [`Merged into ${SPEC_BRANCH} at 2222222.`],
    },
  };
  // Spec #100 whose tickets #101 and #102 are both closed already.
  const allClosed = (overrides: Partial<TrackedIssue> = {}): TrackedIssue[] => [
    issue(100, {
      title: 'Spec: a big change',
      subIssues: { total: 2, completed: 2 },
      ...overrides,
    }),
    issue(101, { parent: { number: 100, state: 'OPEN' }, state: 'CLOSED' }),
    issue(102, { parent: { number: 100, state: 'OPEN' }, state: 'CLOSED' }),
  ];
  const specPr = (draft: boolean): ClosingPr => ({
    number: 50,
    state: 'OPEN',
    head: SPEC_BRANCH,
    draft,
  });
  // Replaces one issue in the tracker's list, as GitHub would change it.
  const change = (list: TrackedIssue[], number: number, overrides: Partial<TrackedIssue>) => {
    const index = list.findIndex((candidate) => candidate.number === number);
    const current = list[index];
    if (current !== undefined) list[index] = { ...current, ...overrides };
  };
  const reasonsFor = (records: RunRecord[], number: number) =>
    records.flatMap((record) =>
      record.kind === 'skip' && record.issue === number ? [record.reason] : [],
    );

  it('a ticket reopened during the spec gate keeps the PR a draft, naming it', async () => {
    const specLog: string[] = [];
    const list = allClosed({ closingPrs: [specPr(true)] });
    const { tracker, ready } = fakeTracker(
      list,
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      specLog,
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes } = fakeSandboxes({
      remote: [SPEC_BRANCH],
      specLog,
      onSpecGate: () => change(list, 101, { state: 'OPEN' }),
    });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ready, []);
    const [finish] = finishRecords(records);
    assert.equal(finish?.action, 'draft');
    assert.match(finish?.detail ?? '', /#101/);
  });

  it('a ticket reopened during CI keeps the PR a draft, naming it', async () => {
    const list = allClosed({ closingPrs: [specPr(true)] });
    const { tracker, ready } = fakeTracker(
      list,
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      [],
      {},
      CLOSED_EARLIER,
    );
    const ciGate = tracker.ciGate;
    tracker.ciGate = async (head) => {
      change(list, 102, { state: 'OPEN' });
      return ciGate(head);
    };
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH] });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ready, []);
    const [finish] = finishRecords(records);
    assert.equal(finish?.action, 'draft');
    assert.match(finish?.detail ?? '', /#102/);
  });

  it('a ticket added and closed during CI, which the PR body does not name, keeps the PR a draft', async () => {
    const list = allClosed({ closingPrs: [specPr(true)] });
    const { tracker, ready } = fakeTracker(
      list,
      { [SPEC_BRANCH]: DRAFT_URL },
      {},
      [],
      {},
      CLOSED_EARLIER,
    );
    const ciGate = tracker.ciGate;
    tracker.ciGate = async (head) => {
      list.push(issue(103, { parent: { number: 100, state: 'OPEN' }, state: 'CLOSED' }));
      return ciGate(head);
    };
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH] });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ready, []);
    const [finish] = finishRecords(records);
    assert.equal(finish?.action, 'draft');
    assert.match(finish?.detail ?? '', /#103/);
  });

  it('a spec closed by another open PR is skipped with the reason, and no PR is opened or marked ready', async () => {
    const otherPr: ClosingPr = { number: 77, state: 'OPEN', head: 'fix/555-other', draft: false };
    const { tracker, ready, prs } = fakeTracker(
      allClosed({ closingPrs: [otherPr] }),
      {},
      {},
      [],
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH] });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(prs, []);
    assert.deepEqual(ready, []);
    assert.deepEqual(finishRecords(records), []);
    assert.ok(reasonsFor(records, 100).includes('open PR #77 closes it'));
  });

  it('a frontier run skips a spec labelled ready-for-human, opening and marking nothing', async () => {
    const { tracker, ready, prs } = fakeTracker(
      allClosed({ labels: ['ready-for-human'] }),
      {},
      {},
      [],
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH] });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(prs, []);
    assert.deepEqual(ready, []);
    assert.ok(reasonsFor(records, 100).includes('handed to a human (ready-for-human)'));
  });

  it('a manual run naming a spec labelled ready-for-human finishes it', async () => {
    const { tracker, ready, prs } = fakeTracker(
      allClosed({ labels: ['ready-for-human'] }),
      {},
      {},
      [],
      {},
      CLOSED_EARLIER,
    );
    const { sandboxes } = fakeSandboxes({ remote: [SPEC_BRANCH] });
    const { runLog } = memoryRunLog();

    await run({
      mode: { kind: 'manual', issues: [100], type: 'feat' },
      tracker,
      sandboxes,
      runLog,
    });

    assert.equal(prs.length, 1);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      [DRAFT_URL.replace('/50', '/1')],
    );
  });
});

describe('a spec finished by the merge of its last ticket', () => {
  // Spec #100 with the one ticket #101, which merges in the run and closes the spec.
  const SPEC_PR_URL = 'https://github.test/pull/1';

  it('records the spec gate, CI and PR writer under the spec, and the merge phases under the ticket', async () => {
    const { tracker } = fakeTracker(specAndTickets().slice(0, 2));
    const { sandboxes } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      phaseRecords(records, 'spec-gate').map((record) => record.issue),
      [100],
    );
    assert.deepEqual(
      phaseRecords(records, 'ci').map((record) => record.issue),
      [100],
    );
    assert.deepEqual(
      phaseRecords(records, 'pr-writer').map((record) => record.issue),
      [100],
    );
    assert.deepEqual(
      phaseRecords(records, 'merger').map((record) => record.issue),
      [101],
    );
    assert.deepEqual(
      phaseRecords(records, 'merge-gate').map((record) => record.issue),
      [101],
    );
    assert.deepEqual(
      finishRecords(records).map((record) => [record.spec, record.action]),
      [[100, 'ready']],
    );
  });

  it("summarises the spec's finish on its PR with its own rows, and the ticket's rows stop at its merge-gate", async () => {
    const { tracker, comments } = fakeTracker(specAndTickets().slice(0, 2));
    const { sandboxes } = fakeSandboxes();
    const { runLog } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(
      comments.map((comment) => comment.url),
      [SPEC_PR_URL],
    );
    const body = comments[0]?.body ?? '';
    assert.match(body, /- #101: merged/);
    assert.match(body, /- #100: ready \(https:\/\/github\.test\/pull\/1\)/);
    assert.match(body, /\| #100 \| spec-gate/);
    assert.match(body, /\| #100 \| pr-writer \|/);
    assert.match(body, /\| #101 \| merge-gate/);
    assert.doesNotMatch(body, /\| #101 \| (spec-gate|ci|pr-writer)/);
  });

  it('leaves the spec PR a draft when its spec gate fails at the cap: a failed run of the spec, not the ticket', async () => {
    const { tracker, comments, ready } = fakeTracker(specAndTickets().slice(0, 2));
    const { sandboxes } = fakeSandboxes({ specGates: { 'feat/100-sandcastle': [false] } });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ready, []);
    assert.deepEqual(
      finishRecords(records).map((record) => [record.spec, record.action]),
      [[100, 'draft']],
    );
    const body = comments.at(-1)?.body ?? '';
    assert.match(body, /- #100: draft \(its spec gate failed \(exit 1\)\)/);
    assert.match(body, /- #101: merged/);
  });
});

describe('the run lock', () => {
  const heldLock = (message: string): RunLock => ({
    acquire: async () => ({ acquired: false, message }),
  });

  it('stops before the tracker, preflight or any branch is touched, and names the lock', async () => {
    let reads = 0;
    let checks = 0;
    const { tracker } = fakeTracker(specAndTickets());
    const counted: Tracker = {
      ...tracker,
      readyIssues: async () => {
        reads++;
        return tracker.readyIssues();
      },
    };
    const { sandboxes, ran, prepared, ensured, classified } = fakeSandboxes();
    const printed: string[] = [];

    const result = await run({
      tracker: counted,
      sandboxes,
      lock: heldLock(
        'Another Sandcastle run holds the lock (/home/a/.cache/sandcastle/run.lock). If no other run is going, remove that folder and start again.',
      ),
      preflight: {
        check: async () => {
          checks++;
          return [];
        },
      },
      print: (line) => printed.push(line),
    });

    assert.equal(result.exitCode, 1);
    assert.equal(reads, 0);
    assert.equal(checks, 0);
    assert.deepEqual([ran, prepared, ensured, classified], [[], [], [], []]);
    assert.ok(
      printed.some((line) => line.includes('run.lock') && line.includes('remove that folder')),
    );
  });

  it('releases the lock when the run ends, whether it publishes, stops at preflight or fails', async () => {
    let released = 0;
    const lock: RunLock = {
      acquire: async () => ({
        acquired: true,
        release: () => {
          released++;
        },
      }),
    };
    const { tracker } = fakeTracker([issue(110)]);

    await run({ tracker, sandboxes: fakeSandboxes().sandboxes, lock });
    assert.equal(released, 1);

    await run({
      tracker,
      sandboxes: fakeSandboxes().sandboxes,
      lock,
      preflight: passingPreflight(['a problem']),
    });
    assert.equal(released, 2);

    const broken: Preflight = {
      check: async () => {
        throw new Error('the host check crashed');
      },
    };
    await assert.rejects(
      run({ tracker, sandboxes: fakeSandboxes().sandboxes, lock, preflight: broken }),
    );
    assert.equal(released, 3);
  });
});

describe('run records and summaries', () => {
  it('writes one phase record per phase, with its model, effort, timing, tokens and outcome', async () => {
    const { tracker } = fakeTracker([issue(80)]);
    const { sandboxes } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    const phases = phaseRecords(records);
    assert.deepEqual(
      phases.map((phase) => phase.phase),
      ['implementer', 'reviewer', 'gate', 'ci', 'pr-writer'],
    );
    const [implementer, reviewer, gate, ci, writer] = phases;
    assert.equal(implementer?.model, 'fake-implementer');
    assert.equal(implementer?.effort, 'default');
    assert.equal(implementer?.iterations, 1);
    assert.deepEqual(implementer?.tokens, [TOKENS]);
    assert.equal(implementer?.completionSignal, '<promise>COMPLETE</promise>');
    assert.equal(implementer?.decision, null);
    assert.equal(implementer?.outcome, 'done');
    assert.equal(reviewer?.model, 'fake-reviewer');
    assert.equal(gate?.model, null);
    assert.equal(gate?.outcome, 'passed');
    assert.equal(gate?.command, GATE_COMMAND);
    assert.equal(ci?.outcome, 'green');
    assert.equal(ci?.detail, 'success');
    assert.match(ci?.head ?? '', /^feat\/80-sandcastle@/);
    assert.deepEqual(writer?.decision, {
      action: 'hand-over',
      reason: 'the gate and CI passed: the PR writer writes the body',
    });
    for (const phase of phases) {
      assert.equal(phase.issue, 80);
      assert.equal(phase.branch, 'feat/80-sandcastle');
      assert.ok(Date.parse(phase.endedAt) >= Date.parse(phase.startedAt));
      assert.equal(phase.durationMs, Date.parse(phase.endedAt) - Date.parse(phase.startedAt));
    }
  });

  it('records a resume with its reason, and an agent that throws as an error phase', async () => {
    const resumed = fakeTracker([issue(81)]);
    const first = fakeSandboxes({ gates: { 'feat/81-sandcastle': [false, true] } });
    const firstLog = memoryRunLog();

    await run({ tracker: resumed.tracker, sandboxes: first.sandboxes, runLog: firstLog.runLog });

    assert.deepEqual(
      phaseRecords(firstLog.records, 'implementer').map((phase) => phase.decision),
      [
        null,
        {
          action: 'resume',
          reason: 'the gate failed (exit 1): the implementer resumes its session',
        },
      ],
    );

    const thrown = fakeTracker([issue(82)]);
    const second = fakeSandboxes({ failing: ['feat/82-sandcastle'] });
    const secondLog = memoryRunLog();

    const result = await run({
      tracker: thrown.tracker,
      sandboxes: second.sandboxes,
      runLog: secondLog.runLog,
    });

    assert.equal(result.exitCode, 1);
    const [implementer] = phaseRecords(secondLog.records);
    assert.equal(implementer?.outcome, 'error');
    assert.equal(implementer?.detail, 'agent exited with code 1');
    assert.equal(implementer?.model, null);
    assert.equal(implementer?.iterations, 0);
  });

  it('posts one summary comment on a standalone PR, with its phases, outcome, duration and tokens', async () => {
    const { tracker, comments } = fakeTracker([issue(83)]);
    const { sandboxes } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.equal(comments.length, 1);
    assert.equal(comments[0]?.url, 'https://github.test/pull/1');
    const body = comments[0]?.body ?? '';
    assert.match(body, /^Sandcastle run summary/);
    assert.match(body, /- #83: opened-pr/);
    assert.match(
      body,
      /\| #83 \| implementer \| fake-implementer \(default\) \| done \| \d+m \d+s \| 100 \/ 2,000 \/ 300 \/ 50 \| — \|/,
    );
    assert.match(body, /\| #83 \| gate 1 \| — \| passed \(exit 0\) \|/);
    assert.match(body, /\| #83 \| pr-writer \|.*hand-over: the gate and CI passed/);
    // Three agent calls of TOKENS each; the checks use none.
    assert.match(body, /Total: \d+m \d+s, tokens 300 \/ 6,000 \/ 900 \/ 150\./);
    assert.deepEqual(
      records.filter((record) => record.kind === 'pr-summary'),
      [
        {
          kind: 'pr-summary',
          pr: 'https://github.test/pull/1',
          action: 'posted',
          detail: 'https://github.test/pull/1',
        },
      ],
    );
  });

  it("summarises a spec's tickets in one comment on the spec PR, with each ticket's merge phases", async () => {
    const { tracker, comments } = fakeTracker(specAndTickets());
    const { sandboxes } = fakeSandboxes();

    await run({ tracker, sandboxes });

    assert.equal(comments.length, 1);
    assert.equal(comments[0]?.url, 'https://github.test/pull/1');
    const body = comments[0]?.body ?? '';
    assert.match(
      body,
      /- #101: merged \(feat\/100-sandcastle at feat\/100-sandcastle@merge-commit-of-101\)/,
    );
    assert.match(
      body,
      /- #102: merged \(feat\/100-sandcastle at feat\/100-sandcastle@merge-commit-of-102\)/,
    );
    assert.match(body, /\| #101 \| merger \| fake-merger \(default\) \| done \|/);
    assert.match(body, /\| #102 \| merge-gate 1 \| — \| passed \(exit 0\) \|/);
  });

  it('a failed summary post fails the run, and is logged with the reason', async () => {
    const { tracker } = fakeTracker([issue(84)]);
    const failing: Tracker = {
      ...tracker,
      commentPr: async () => {
        throw new Error('gh: 403 Forbidden');
      },
    };
    const { sandboxes } = fakeSandboxes();
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker: failing, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(records.at(-1), {
      kind: 'pr-summary',
      pr: 'https://github.test/pull/1',
      action: 'failed',
      detail: 'gh: 403 Forbidden',
    });
  });

  it('posts no summary where the run opened no PR', async () => {
    const { tracker, comments } = fakeTracker([issue(85)]);
    const { sandboxes } = fakeSandboxes({ empty: ['feat/85-sandcastle'] });

    await run({ tracker, sandboxes });

    assert.deepEqual(comments, []);
  });
});

// A spec of two layers: 101 and 102 are ready; 103 waits on 101 and 104 on 102.
// The frontier re-read sees only the issues still open, and counts each open blocker.
const twoLayers = (): TrackedIssue[] => [
  issue(100, { title: 'Spec: two layers', subIssues: { total: 4, completed: 0 } }),
  issue(101, { parent: { number: 100, state: 'OPEN' } }),
  issue(102, { parent: { number: 100, state: 'OPEN' } }),
  issue(103, { parent: { number: 100, state: 'OPEN' } }),
  issue(104, { parent: { number: 100, state: 'OPEN' } }),
];
const TWO_LAYER_BLOCKERS: Record<number, number[]> = { 103: [101], 104: [102] };

const graphTracker = (
  issues: TrackedIssue[],
  blockers: Record<number, readonly number[]>,
  closeFailures: number[] = [],
) => {
  const fake = fakeTracker(issues, {}, {}, [], {}, {}, closeFailures);
  const isOpen = (number: number) => !fake.closed.some((close) => close.number === number);
  const tracker: Tracker = {
    ...fake.tracker,
    readyIssues: async () =>
      issues
        .filter((candidate) => isOpen(candidate.number))
        .map((candidate) => ({
          ...candidate,
          openBlockers: (blockers[candidate.number] ?? []).filter(isOpen).length,
        })),
  };
  return { ...fake, tracker };
};

const cycleRecords = (records: RunRecord[]) =>
  records.flatMap((record) =>
    record.kind === 'cycle'
      ? [{ cycle: record.cycle, cap: record.cap, issues: record.issues }]
      : [],
  );

const cycleStops = (records: RunRecord[]) =>
  records.flatMap((record) =>
    record.kind === 'cycle-stop'
      ? [{ cycles: record.cycles, cap: record.cap, reason: record.reason }]
      : [],
  );

describe('cycles', () => {
  it('by default works only the tickets ready at the start, and stops after one cycle', async () => {
    const { tracker, closed } = graphTracker(twoLayers(), TWO_LAYER_BLOCKERS);
    const { sandboxes, ran } = fakeSandboxes();
    const log = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog: log.runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual([...ran].sort(), ['feat/101-sandcastle', 'feat/102-sandcastle']);
    assert.deepEqual(closed.map((close) => close.number).sort(), [101, 102]);
    assert.deepEqual(cycleRecords(log.records), [{ cycle: 1, cap: 1, issues: [101, 102] }]);
    assert.deepEqual(cycleStops(log.records), [
      { cycles: 1, cap: 1, reason: 'the cap of 1 cycle is reached' },
    ]);
  });

  it('with a cap of 1, stops after one cycle even though its merges unblocked more', async () => {
    const { tracker } = graphTracker(twoLayers(), TWO_LAYER_BLOCKERS);
    const { sandboxes, ran } = fakeSandboxes();

    await run({ tracker, sandboxes, limits: { cycles: 1 } });

    assert.deepEqual([...ran].sort(), ['feat/101-sandcastle', 'feat/102-sandcastle']);
  });

  it('with a cap of 2, starts the tickets its merges unblocked in the same run, forked from the merged spec branch', async () => {
    const { tracker, closed } = graphTracker(twoLayers(), TWO_LAYER_BLOCKERS);
    const { sandboxes, ran, opened } = fakeSandboxes();
    const log = memoryRunLog();

    const result = await run({ tracker, sandboxes, limits: { cycles: 2 }, runLog: log.runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual([...ran].sort(), [
      'feat/101-sandcastle',
      'feat/102-sandcastle',
      'feat/103-sandcastle',
      'feat/104-sandcastle',
    ]);
    assert.deepEqual(closed.map((close) => close.number).sort(), [101, 102, 103, 104]);
    assert.deepEqual(
      opened.filter((open) => open.branch === 'feat/103-sandcastle'),
      [{ branch: 'feat/103-sandcastle', base: 'feat/100-sandcastle' }],
    );
    assert.deepEqual(cycleRecords(log.records), [
      { cycle: 1, cap: 2, issues: [101, 102] },
      { cycle: 2, cap: 2, issues: [103, 104] },
    ]);
    assert.deepEqual(cycleStops(log.records), [
      { cycles: 2, cap: 2, reason: 'the cap of 2 cycles is reached' },
    ]);
  });

  it('stops cycling when no issue is ready, before the cap', async () => {
    const { tracker } = graphTracker(twoLayers(), TWO_LAYER_BLOCKERS);
    const { sandboxes } = fakeSandboxes();
    const log = memoryRunLog();

    const result = await run({ tracker, sandboxes, limits: { cycles: 5 }, runLog: log.runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(
      cycleRecords(log.records).map((cycle) => cycle.cycle),
      [1, 2],
    );
    assert.deepEqual(cycleStops(log.records), [
      { cycles: 2, cap: 5, reason: 'no issue is ready for another cycle' },
    ]);
  });

  it('starts no new cycle after an agent error, and fails the run', async () => {
    const { tracker } = graphTracker(twoLayers(), TWO_LAYER_BLOCKERS);
    // 102's implementer throws. 103 is unblocked by 101, which merges, so only the
    // error keeps the run from starting it.
    const { sandboxes, ran } = fakeSandboxes({ failing: ['feat/102-sandcastle'] });
    const log = memoryRunLog();

    const result = await run({ tracker, sandboxes, limits: { cycles: 3 }, runLog: log.runLog });

    assert.equal(result.exitCode, 1);
    assert.deepEqual([...ran].sort(), ['feat/101-sandcastle', 'feat/102-sandcastle']);
    assert.deepEqual(
      cycleRecords(log.records).map((cycle) => cycle.cycle),
      [1],
    );
    assert.deepEqual(cycleStops(log.records), [
      { cycles: 1, cap: 3, reason: 'an agent error: no new cycle starts' },
    ]);
  });

  it("works a manual run's named issues in one cycle, whatever the cap", async () => {
    const { tracker } = graphTracker(twoLayers(), TWO_LAYER_BLOCKERS);
    const { sandboxes, ran } = fakeSandboxes();
    const log = memoryRunLog();

    await run({
      mode: { kind: 'manual', issues: [101, 102], type: 'feat' },
      tracker,
      sandboxes,
      limits: { cycles: 2 },
      runLog: log.runLog,
    });

    assert.deepEqual([...ran].sort(), ['feat/101-sandcastle', 'feat/102-sandcastle']);
    assert.deepEqual(
      cycleRecords(log.records).map((cycle) => cycle.cycle),
      [1],
    );
    assert.deepEqual(cycleStops(log.records), [
      { cycles: 1, cap: 2, reason: 'manual mode works the named issues once' },
    ]);
  });

  it('works a manual run naming the same issue twice once, keeping the order of the rest', async () => {
    const { tracker } = graphTracker(twoLayers(), TWO_LAYER_BLOCKERS);
    const { sandboxes, ran } = fakeSandboxes();
    const printed: string[] = [];

    const result = await run({
      mode: { kind: 'manual', issues: [102, 101, 102, 101], type: 'feat' },
      tracker,
      sandboxes,
      print: (line) => printed.push(line),
    });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, ['feat/102-sandcastle', 'feat/101-sandcastle']);
    assert.ok(printed.some((line) => line.includes('#101') && line.includes('#102')));
  });

  it('refuses a cap that is not a positive integer, before any sandbox opens', async () => {
    const { tracker } = graphTracker(twoLayers(), TWO_LAYER_BLOCKERS);
    const { sandboxes, ran } = fakeSandboxes();

    await assert.rejects(
      run({ tracker, sandboxes, limits: { cycles: 0 } }),
      /cycles limit must be a positive integer/,
    );
    assert.deepEqual(ran, []);
  });
});

// Resuming from GitHub: what an interrupted run leaves, and what the next run reads.
describe('resuming', () => {
  it("a standalone issue whose own draft PR is open continues on its branch, with the PR's checklist and commits, and opens no PR", async () => {
    const url = 'https://github.test/pull/91';
    const { tracker, prs, ready } = fakeTracker(
      [
        issue(21, {
          labels: ['ready-for-agent', 'type:fix'],
          closingPrs: [{ number: 91, state: 'OPEN', head: 'feat/21-sandcastle', draft: true }],
        }),
      ],
      { 'feat/21-sandcastle': url },
      {},
      [],
      {},
      { bodies: { [url]: '- [ ] the checklist' } },
    );
    const { sandboxes, ran, contexts } = fakeSandboxes({
      remote: ['feat/21-sandcastle'],
      commitLog: { 'feat/21-sandcastle': ['abc1234 Add the thing'] },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, ['feat/21-sandcastle']);
    assert.deepEqual(contexts['feat/21-sandcastle'], {
      checklist: '- [ ] the checklist',
      commits: 'abc1234 Add the thing',
    });
    // Its type comes from the branch it has, not from the label that names another type.
    assert.deepEqual(
      records.filter((record) => record.kind === 'select'),
      [{ kind: 'select', issue: 21, branch: 'feat/21-sandcastle', typeFrom: 'branch' }],
    );
    assert.deepEqual(prs, []);
    assert.deepEqual(
      ready.map((pr) => pr.url),
      [url],
    );
  });

  it('a standalone issue whose own PR is ready for review is not run again', async () => {
    const { tracker } = fakeTracker([
      issue(21, {
        closingPrs: [{ number: 91, state: 'OPEN', head: 'feat/21-sandcastle', draft: false }],
      }),
    ]);
    const { sandboxes, ran } = fakeSandboxes({ remote: ['feat/21-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, []);
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip'),
      [{ kind: 'skip', issue: 21, reason: 'its PR #91 is ready for review' }],
    );
  });

  it('a spec ticket whose branch is pushed continues on it, on its spec branch, whatever type its label names', async () => {
    const { tracker } = fakeTracker([
      issue(100, { title: 'Spec: a big change', subIssues: { total: 1, completed: 0 } }),
      issue(101, {
        labels: ['ready-for-agent', 'type:fix'],
        parent: { number: 100, state: 'OPEN' },
      }),
    ]);
    const { sandboxes, ran, opened, contexts } = fakeSandboxes({
      remote: ['feat/100-sandcastle', 'feat/101-sandcastle'],
      commitLog: { 'feat/101-sandcastle': ['def5678 Start the ticket'] },
    });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(ran, ['feat/101-sandcastle']);
    assert.deepEqual(opened, [{ branch: 'feat/101-sandcastle', base: 'feat/100-sandcastle' }]);
    assert.deepEqual(contexts['feat/101-sandcastle'], {
      checklist: '',
      commits: 'def5678 Start the ticket',
    });
  });

  it('skips a closed ticket, and never picks a spec', async () => {
    const { tracker } = fakeTracker([
      issue(100, { title: 'Spec: a big change', subIssues: { total: 2, completed: 1 } }),
      issue(101, {
        state: 'CLOSED',
        parent: { number: 100, state: 'OPEN' },
      }),
      issue(102, { parent: { number: 100, state: 'OPEN' } }),
    ]);
    const { sandboxes, ran } = fakeSandboxes({ remote: ['feat/100-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    await run({ tracker, sandboxes, runLog });

    assert.deepEqual(ran, ['feat/102-sandcastle']);
    assert.deepEqual(
      records.filter((record) => record.kind === 'skip'),
      [
        { kind: 'skip', issue: 100, reason: 'a spec: its sub-issues are worked as tickets' },
        { kind: 'skip', issue: 101, reason: 'already closed' },
      ],
    );
  });

  it('a run stopped between phases is resumed from GitHub: the next run continues the branch, opens no second PR and keeps every pushed commit', async () => {
    const url = 'https://github.test/pull/1';
    const firstEvents: Record<string, string[]> = {};
    const first = fakeTracker([issue(91)], {}, firstEvents);
    const firstRun = fakeSandboxes({
      implementerIterations: 3,
      stopAfter: { 'feat/91-sandcastle': 2 },
      events: firstEvents,
    });

    const interrupted = await run({ tracker: first.tracker, sandboxes: firstRun.sandboxes });

    assert.equal(interrupted.exitCode, 1);
    assert.equal(first.prs.length, 1);
    assert.equal(first.prs[0]?.draft, true);

    const secondEvents: Record<string, string[]> = {};
    const second = fakeTracker(
      [issue(91)],
      { 'feat/91-sandcastle': url },
      secondEvents,
      [],
      {},
      { bodies: { [url]: first.prs[0]?.body ?? '' } },
    );
    const resumed = fakeSandboxes({
      remote: ['feat/91-sandcastle'],
      implementerIterations: 3,
      commitLog: { 'feat/91-sandcastle': ['iteration 2', 'iteration 1'] },
      events: secondEvents,
    });

    const result = await run({ tracker: second.tracker, sandboxes: resumed.sandboxes });

    assert.equal(result.exitCode, 0);
    assert.deepEqual(resumed.ran, ['feat/91-sandcastle']);
    assert.equal(resumed.contexts['feat/91-sandcastle']?.commits, 'iteration 2\niteration 1');
    assert.deepEqual(resumed.pushed, ['feat/91-sandcastle']);
    assert.deepEqual(second.prs, []);
    assert.ok(!secondEvents['feat/91-sandcastle']?.includes('open-draft'));
    assert.deepEqual(
      second.ready.map((pr) => pr.url),
      [url],
    );
  });
});

describe('errors', () => {
  it('after an agent error, no new sandbox opens and the run exits non-zero, with the branches and draft PRs left in place', async () => {
    const { tracker, prs } = fakeTracker([issue(1), issue(2), issue(3)]);
    const { sandboxes, ran } = fakeSandboxes({ failing: ['feat/1-sandcastle'] });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog, limits: { parallelSandboxes: 1 } });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(ran, ['feat/1-sandcastle']);
    assert.deepEqual(prs, []);
    assert.deepEqual(
      outcomeRecords(records).map((record) => [record.issue, record.outcome]),
      [
        [1, 'interrupted'],
        [2, 'interrupted'],
        [3, 'interrupted'],
      ],
    );
  });

  it('lets a sandbox in flight finish its current phase, and launches no phase after it', async () => {
    const events: Record<string, string[]> = {};
    const { tracker, prs } = fakeTracker([issue(1), issue(2)], {}, events);
    const { sandboxes } = fakeSandboxes({
      failing: ['feat/1-sandcastle'],
      implementerIterations: 2,
      events,
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({ tracker, sandboxes, runLog });

    assert.equal(result.exitCode, 1);
    // Issue 2's first iteration was in flight: it is pushed, drafted, and no second one starts.
    assert.deepEqual(events['feat/2-sandcastle'], ['implement', 'push', 'open-draft']);
    assert.deepEqual(
      prs.map((pr) => [pr.head, pr.draft]),
      [['feat/2-sandcastle', true]],
    );
    assert.deepEqual(
      outcomeRecords(records).map((record) => record.outcome),
      ['interrupted', 'interrupted'],
    );
  });
});

describe('handing over', () => {
  // An earlier run's summary, as its PR or issue carries it. Each one is its own run
  // unless the test names it.
  let earlier = 0;
  const priorRun = (number: number, outcome: string, log?: string, id?: string) =>
    runSummary([{ number, outcome, detail: 'an earlier failure', phases: [] }], {
      id: id ?? `earlier-run-${++earlier}`,
      log,
    });

  it('hands a standalone issue to a human at the configured number of failed runs, with a comment that gives the reason and the log', async () => {
    const url = 'https://github.test/pull/21';
    const { tracker, handed } = fakeTracker(
      [issue(21)],
      { 'feat/21-sandcastle': url },
      {},
      [],
      {},
      { comments: { [url]: [priorRun(21, 'draft'), priorRun(21, 'failed')] } },
    );
    const { sandboxes } = fakeSandboxes({
      remote: ['feat/21-sandcastle'],
      gates: { 'feat/21-sandcastle': [false] },
    });
    const { runLog, records } = memoryRunLog();

    const result = await run({
      tracker,
      sandboxes,
      runLog: { ...runLog, path: '.sandcastle/logs/run-test.jsonl' },
    });

    assert.equal(result.exitCode, 1);
    assert.equal(handed.length, 1);
    assert.equal(handed[0]?.number, 21);
    assert.match(handed[0]?.comment ?? '', /in 3 runs/);
    assert.match(
      handed[0]?.comment ?? '',
      /Last failure: https:\/\/github\.test\/pull\/21 stays a draft: its gate failed \(exit 1\)/,
    );
    assert.match(handed[0]?.comment ?? '', /Last run log: `\.sandcastle\/logs\/run-test\.jsonl`/);
    assert.deepEqual(
      records.filter((record) => record.kind === 'hand-over'),
      [
        {
          kind: 'hand-over',
          issue: 21,
          attempts: 3,
          action: 'handed-over',
          detail: 'https://github.test/pull/21 stays a draft: its gate failed (exit 1)',
        },
      ],
    );
  });

  it('does not hand over below the configured number, and an interrupted run does not count', async () => {
    const url = 'https://github.test/pull/21';
    const { tracker, handed } = fakeTracker(
      [issue(21)],
      { 'feat/21-sandcastle': url },
      {},
      [],
      {},
      {
        comments: {
          [url]: [priorRun(21, 'interrupted'), priorRun(21, 'interrupted'), priorRun(21, 'draft')],
        },
      },
    );
    const { sandboxes } = fakeSandboxes({
      remote: ['feat/21-sandcastle'],
      gates: { 'feat/21-sandcastle': [false] },
    });

    await run({ tracker, sandboxes });

    // One prior failed run and this one: two, under the limit of three.
    assert.deepEqual(handed, []);
  });

  it('takes the configured limit', async () => {
    const url = 'https://github.test/pull/21';
    const { tracker, handed } = fakeTracker(
      [issue(21)],
      { 'feat/21-sandcastle': url },
      {},
      [],
      {},
      { comments: { [url]: [priorRun(21, 'failed')] } },
    );
    const { sandboxes } = fakeSandboxes({
      remote: ['feat/21-sandcastle'],
      gates: { 'feat/21-sandcastle': [false] },
    });

    await run({ tracker, sandboxes, limits: { failedAttempts: 2 } });

    assert.equal(handed.length, 1);
  });

  it("hands over a ticket on its spec PR's count of failed runs", async () => {
    const specUrl = 'https://github.test/pull/50';
    const { tracker, handed } = fakeTracker(
      [
        issue(100, { title: 'Spec: a big change', subIssues: { total: 1, completed: 0 } }),
        issue(101, { parent: { number: 100, state: 'OPEN' } }),
      ],
      { 'feat/100-sandcastle': specUrl },
      {},
      [],
      {},
      { comments: { [specUrl]: [priorRun(101, 'failed'), priorRun(101, 'failed')] } },
    );
    const { sandboxes } = fakeSandboxes({
      remote: ['feat/100-sandcastle'],
      gates: { 'feat/101-sandcastle': [false] },
    });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(
      handed.map((hand) => hand.number),
      [101],
    );
  });

  it('never hands over in a manual run, whose issues keep their labels', async () => {
    const url = 'https://github.test/pull/21';
    const { tracker, handed } = fakeTracker(
      [issue(21)],
      { 'feat/21-sandcastle': url },
      {},
      [],
      {},
      {
        comments: {
          [url]: [priorRun(21, 'failed'), priorRun(21, 'failed'), priorRun(21, 'failed')],
        },
      },
    );
    const { sandboxes } = fakeSandboxes({
      remote: ['feat/21-sandcastle'],
      gates: { 'feat/21-sandcastle': [false] },
    });

    await run({ tracker, sandboxes, mode: { kind: 'manual', issues: [21], type: 'feat' } });

    assert.deepEqual(handed, []);
  });

  it("posts a ticket's summary on the ticket while its spec has no PR, and hands it over at the configured number", async () => {
    const { tracker, handed, comments, issueSummaries } = fakeTracker(
      [
        issue(100, { title: 'Spec: a big change', subIssues: { total: 1, completed: 0 } }),
        issue(101, { parent: { number: 100, state: 'OPEN' } }),
      ],
      {},
      {},
      [],
      {},
      { issueComments: { 101: [priorRun(101, 'failed'), priorRun(101, 'failed')] } },
    );
    const { sandboxes } = fakeSandboxes({ gates: { 'feat/101-sandcastle': [false] } });

    const result = await run({ tracker, sandboxes });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(comments, []);
    assert.deepEqual(
      issueSummaries.map((summary) => summary.number),
      [101],
    );
    assert.match(issueSummaries[0]?.body ?? '', /sandcastle-run /);
    assert.deepEqual(
      handed.map((hand) => [hand.number, /in 3 runs/.test(hand.comment)]),
      [[101, true]],
    );
  });

  it('counts a standalone issue that fails before its first push, and hands it over at the configured number', async () => {
    const { tracker, handed, issueSummaries } = fakeTracker(
      [issue(21)],
      {},
      {},
      [],
      {},
      { issueComments: { 21: [priorRun(21, 'failed'), priorRun(21, 'failed')] } },
    );
    const { sandboxes } = fakeSandboxes();
    const pushFails: typeof sandboxes = {
      ...sandboxes,
      push: async () => {
        throw new Error('push rejected');
      },
    };

    const result = await run({ tracker, sandboxes: pushFails });

    assert.equal(result.exitCode, 1);
    assert.deepEqual(
      issueSummaries.map((summary) => summary.number),
      [21],
    );
    assert.deepEqual(
      handed.map((hand) => hand.number),
      [21],
    );
  });

  it('counts a run that is on both the spec PR and the ticket once', async () => {
    const specUrl = 'https://github.test/pull/50';
    const { tracker, handed } = fakeTracker(
      [
        issue(100, { title: 'Spec: a big change', subIssues: { total: 1, completed: 0 } }),
        issue(101, { parent: { number: 100, state: 'OPEN' } }),
      ],
      { 'feat/100-sandcastle': specUrl },
      {},
      [],
      {},
      {
        comments: { [specUrl]: [priorRun(101, 'failed', undefined, 'run-a')] },
        issueComments: {
          101: [
            priorRun(101, 'failed', undefined, 'run-a'),
            priorRun(101, 'failed', undefined, 'run-b'),
          ],
        },
      },
    );
    const { sandboxes } = fakeSandboxes({ gates: { 'feat/101-sandcastle': [false] } });

    await run({ tracker, sandboxes });

    // Two earlier runs, each once, and this one: three, so the ticket is handed over.
    assert.equal(handed.length, 1);
    assert.match(handed[0]?.comment ?? '', /in 3 runs/);
  });

  it('does not hand over on a run counted on both the spec PR and the ticket twice', async () => {
    const specUrl = 'https://github.test/pull/50';
    const { tracker, handed } = fakeTracker(
      [
        issue(100, { title: 'Spec: a big change', subIssues: { total: 1, completed: 0 } }),
        issue(101, { parent: { number: 100, state: 'OPEN' } }),
      ],
      { 'feat/100-sandcastle': specUrl },
      {},
      [],
      {},
      {
        comments: { [specUrl]: [priorRun(101, 'failed', undefined, 'run-a')] },
        issueComments: { 101: [priorRun(101, 'failed', undefined, 'run-a')] },
      },
    );
    const { sandboxes } = fakeSandboxes({ gates: { 'feat/101-sandcastle': [false] } });

    await run({ tracker, sandboxes });

    // One earlier run, counted once, and this one: two, under the limit of three.
    assert.deepEqual(handed, []);
  });
});
