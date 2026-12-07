// The run orchestrator: one Sandcastle run, driven through four ports.
//
//   Lock       A host-wide lock: one run at a time, taken before anything else.
//   Tracker    GitHub: the ready-for-agent issues, their PRs and their closing.
//   Sandboxes  Sandcastle plus the host's git: agents, the gate, sandboxes and pushes.
//   RunLog     A JSONL file: one record per phase (an agent call or a check), per
//              decision, per agent stream event and per summary comment.
//
// Every phase is timed and recorded with its model, effort, tokens and outcome,
// and each run posts one summary comment on each PR it touched (summarise in
// run-summary.ts). The agents' GitHub token is read-only: the host writes.
//
// Agents write code; the harness runs the gate. Per issue: the implementer
// works the issue, the reviewer refines the branch, then the gate (type-check,
// lint and unit tests of the affected packages) runs as a plain command with no
// model. A failed gate goes back to the implementer's session as a follow-up,
// and the reviewer and the gate run again, within the implementer's iteration
// cap. A standalone issue's passing gate is pushed, and the required `CI / Gate`
// check on that head decides whether its PR is ready: red CI goes back to the
// implementer the same way. The PR writer gets the gate's and CI's results as
// facts, and a PR that is not ready stays a draft, with the reason in the run log.
//
// A ticket is an issue whose native parent is an open spec. Its branch forks
// from the spec branch, its gate compares with that branch, and it gets no PR.
// Once its gate passes, a merger agent merges it into the spec branch, the
// harness runs the gate on the spec branch (no model), and only then is the
// spec branch pushed and the ticket closed at the merge commit. A failed merge
// leaves the ticket open, and the next run retries it. After each merge, the
// spec's draft PR (branch to develop) is opened by the first and updated by the
// rest: its body starts `Closes #<spec>` and lists the tickets with their state.
//
// When the merge closes the spec's last open ticket, the same merger finishes the
// spec: the spec gate runs on the spec branch (no model), then the required
// `CI / Gate` check on its pushed head. A red gate or CI goes back to the merger's
// session as a follow-up, within its cap, and both run again. When both pass, the
// PR writer writes the body from their results and the tickets' merge commits,
// and the host marks the spec PR ready. Otherwise it stays a draft, with the reason.
// Any run finishes a spec whose tickets are all closed, after its cycles: a frontier
// run reads the open specs, and a manual run finishes the specs it names. A spec
// whose PR is ready is skipped, as is one another open PR closes, and one labelled
// `ready-for-human` in a frontier run. A missing PR is opened before the finish.
//
// A run works in cycles, up to `cycles` (SANDCASTLE_CYCLES, default 1). After a
// cycle's merges, the frontier is read again and the tickets they unblocked start,
// so a spec's layers are worked one per cycle. No cycle starts after an agent
// error, or when no issue is ready. Each cycle's start and the stop are logged.
//
// A run resumes from GitHub, after any interruption. An issue or ticket whose
// Sandcastle branch is on origin continues on it, whatever type the branch has, with
// its PR's checklist (a ticket's: the spec PR's) and its commits as context. An
// issue whose own draft PR is open stays on the frontier; one whose PR is ready
// for review does not, and another open PR that closes it keeps it off. Each run's
// summary on its PR, or on the issue when it has no PR yet, records its outcomes,
// machine-readably: after the configured number of failed runs, the issue is handed
// to a human (`ready-for-human`).
//
// An agent error (a phase whose port threw) stops the run launching anything new:
// no sandbox opens, and no later phase starts, though a phase in flight finishes.
// Those issues are `interrupted`, not failed; their branches and draft PRs stay.
//
// Before any of that, the lock and the preflight port come first: a run that
// cannot work stops before the tracker is read or any sandbox starts.
//
// This module decides; the ports act. It reads no files, environment or network,
// so its tests drive whole runs with in-memory fakes.

import { randomUUID } from 'node:crypto';
import { decidePrTitleSuggestion } from '../.github/scripts/ci-policy.mjs';
// The branch policy's types. Its branch-only `hotfix` is left out: hotfixes go to main.
import { CONVENTIONAL_COMMIT_TYPES as BRANCH_TYPES } from '../.github/scripts/policy/config.mjs';
import { recordedOutcomes, runSummary, type SummarizedIssue } from './run-summary.ts';

/** A branch type: one of the branch policy's Conventional Commits types. */
type BranchType = (typeof BRANCH_TYPES)[number];

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

/** The native parent of an issue. An open parent is the spec this issue is a ticket of. */
export interface ParentIssue {
  readonly number: number;
  readonly state: 'OPEN' | 'CLOSED';
}

/** What the tracker knows about an issue: everything the frontier rules read. */
export interface TrackedIssue {
  readonly number: number;
  readonly title: string;
  readonly state: 'OPEN' | 'CLOSED';
  readonly labels: readonly string[];
  readonly author: IssueAuthor | null;
  /** Open issues natively linked as blocking this one. */
  readonly openBlockers: number;
  readonly subIssues: { readonly total: number; readonly completed: number };
  readonly assignees: number;
  /** Pull requests that close this issue when merged. */
  readonly closingPrs: readonly ClosingPr[];
  /** The native parent, or null for an issue with no parent. */
  readonly parent: ParentIssue | null;
}

export interface IssueAuthor {
  readonly login: string;
  readonly isBot: boolean;
  /** GitHub's author association: OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE, ... */
  readonly association: string;
}

/** A sub-issue of a spec: one of its tickets, open or closed. */
export interface SubIssue {
  readonly number: number;
  readonly title: string;
  readonly state: 'OPEN' | 'CLOSED';
}

export interface ClosingPr {
  readonly number: number;
  readonly state: 'OPEN' | 'CLOSED' | 'MERGED';
  readonly head: string;
  readonly draft: boolean;
}

export interface Tracker {
  /** Every open issue labelled `ready-for-agent`. */
  readyIssues(): Promise<readonly TrackedIssue[]>;
  /** One issue by number, for manual mode. */
  issue(number: number): Promise<TrackedIssue | undefined>;
  /** The URL of the open PR whose head is `branch`, if there is one. */
  openPrFor(branch: string): Promise<string | undefined>;
  /** Opens a PR, as a draft when `draft` is set, and returns its URL. */
  openPr(pr: {
    head: string;
    base: string;
    title: string;
    body: string;
    draft: boolean;
  }): Promise<string>;
  /** Replaces an open PR's body and marks it ready for review. A ready PR stays ready. */
  markReady(url: string, body: string): Promise<void>;
  /** Replaces an open PR's body, and leaves its draft state as it is. */
  updatePrBody(url: string, body: string): Promise<void>;
  /** Posts a comment on a PR. */
  commentPr(url: string, body: string): Promise<void>;
  /** Posts a comment on an issue. */
  commentIssue(number: number, body: string): Promise<void>;
  /** A PR's body. */
  prBody(url: string): Promise<string>;
  /** The bodies of a PR's comments, oldest first. */
  prComments(url: string): Promise<readonly string[]>;
  /** The bodies of an issue's comments, oldest first. */
  issueComments(number: number): Promise<readonly string[]>;
  /**
   * Hands an issue to a human: posts `comment` on it, then replaces its
   * `ready-for-agent` label with `ready-for-human`, which takes it off the frontier.
   */
  handOver(number: number, comment: string): Promise<void>;
  /** A spec's sub-issues, with their states. */
  subIssues(number: number): Promise<readonly SubIssue[]>;
  /** Every open issue that has sub-issues: the specs, labelled or not. */
  openSpecs(): Promise<readonly TrackedIssue[]>;
  /**
   * Waits for the required `CI / Gate` check on commit `head` and returns its
   * result. A check that gives no result in time is `unknown`, not red.
   */
  ciGate(head: string): Promise<CiResult>;
  /** Closes an issue as completed, with a comment. */
  closeIssue(number: number, comment: string): Promise<void>;
}

/** The required `CI / Gate` check on a pushed head. */
export interface CiResult {
  /** green: it passed. red: it failed, so the code needs a fix. unknown: no result came in time. */
  readonly state: 'green' | 'red' | 'unknown';
  /** GitHub's conclusion, or why there is none: `success`, `failure`, `no result in time`. */
  readonly conclusion: string;
  /** The check run's page, when there is one. */
  readonly url: string | undefined;
  /** The end of what the check run reported: enough to see what failed. */
  readonly summary: string;
}

/**
 * An issue's own branches, as its phase records name them: the issue, its branch,
 * and for a ticket the spec branch it is built on and merged into.
 */
interface IssueBranches {
  readonly issue: number;
  readonly branch: string;
  readonly specBranch?: string;
}

/** A CI check the checks run after their gate: the pushed head's, when the work has CI. */
interface CiPlan {
  /** The branch whose head is pushed and checked. */
  readonly branch: string;
  /** How the check's print names it, e.g. `ci #12`. */
  readonly printed: string;
  /** Where a red check is, for the resume's reason: the spec PR's head, or nothing. */
  readonly where: string;
  /** Pushes the head CI checks, before it runs. */
  readonly publish: () => Promise<void>;
  /** Resumes the agent's session for one iteration, with the failed check. */
  readonly resumeWithCi: (ci: CiResult) => Promise<AgentCall>;
}

/** One finish's checks: its agent, its gate, and CI when the work has it. */
interface ChecksPlan {
  readonly own: IssueBranches;
  /** The agent whose session a failed check resumes, and the iterations it counts. */
  readonly agent: 'implementer' | 'merger';
  readonly iterations: number;
  readonly cap: number;
  /** The agent's call, as its record needs it: a resumed session's facts. */
  readonly agentFacts: (call: AgentCall) => PhaseFacts;
  /** The gate's phase: `gate`, `merge-gate` or `spec-gate`. */
  readonly gatePhase: 'gate' | 'merge-gate' | 'spec-gate';
  /** The gate's name in a resume's reason, e.g. `spec gate`. */
  readonly gateName: string;
  /** How the gate's print names it, e.g. `gate #12`. */
  readonly printed: string;
  readonly runGate: () => Promise<GateResult>;
  /** Resumes the agent's session for one iteration, with the failed gate. */
  readonly resumeWithGate: (gate: GateResult) => Promise<AgentCall>;
  /** Runs before each gate: the reviewer, for the work of an issue. */
  readonly beforeGate?: () => Promise<void>;
  /** Runs after each resumed call: the push that publishes its fix. */
  readonly afterResume?: () => Promise<void>;
  /** CI after a passing gate, or undefined when the work has no CI (a ticket). */
  readonly ci: CiPlan | undefined;
}

/**
 * How the checks ended. `stopped`: `gate` when the gate failed at the cap, `ci`
 * when CI is not green at the end. `checked`: CI's result and the head it checked,
 * set once the gate passes when the work has CI.
 */
interface ChecksOutcome {
  readonly gate: GateResult;
  readonly iterations: number;
  readonly stopped?: 'gate' | 'ci';
  readonly checked?: { readonly ci: CiResult; readonly head: string };
}

/** The work one sandbox does for one issue. */
export interface Task {
  readonly issue: number;
  readonly title: string;
  readonly branch: string;
  readonly variant: string | undefined;
  /** Set when the branch already exists on origin: the work continues on it. */
  readonly previous: PreviousWork | undefined;
}

/**
 * What an earlier run left on a branch that the next run continues from: the PR's
 * checklist (a spec PR's ticket list, for a ticket) and the branch's commits.
 */
export interface PreviousWork {
  /** The PR's body, as it stands; empty when no PR is open yet. */
  readonly checklist: string;
  /** One line per commit the branch has that its base lacks, newest first. */
  readonly commits: string;
}

/** A ticket merged into its spec branch by the merger. */
export interface MergeTask {
  readonly issue: number;
  readonly title: string;
  readonly ticketBranch: string;
  readonly specBranch: string;
}

/** A spec whose tickets are all closed: the run finishes it. */
export interface SpecTask {
  readonly number: number;
  readonly title: string;
  readonly branch: string;
}

/** A ticket of a finished spec, as the spec PR's body lists it. */
export interface SpecTicket {
  readonly number: number;
  readonly title: string;
  /** Its merge commit on the spec branch, from its closing comment; undefined when there is none. */
  readonly mergeCommit: string | undefined;
}

/**
 * The host's checks, run before any sandbox starts: tokens, GitHub credentials,
 * the VM and the sandbox image. Each returns one message per failed check; an
 * empty list means the run can work.
 */
export interface Preflight {
  check(): Promise<readonly string[]>;
}

/**
 * The host-wide run lock. It is taken before the tracker is read or any branch
 * is touched, and released when the run ends, so two runs never work the same
 * tracker or branches at once.
 */
export interface RunLock {
  acquire(): Promise<LockResult>;
}

export type LockResult =
  | { readonly acquired: true; readonly release: () => void | Promise<void> }
  | { readonly acquired: false; readonly message: string };

/** The type classifier's answer, and the call that gave it. */
export interface TypeAnswer {
  /** The model's text: a type wrapped in `<type>` tags, as the classifier prompt asks. */
  readonly answer: string;
  readonly call: AgentCall;
}

export interface Sandboxes {
  /** Asks a model which of `types` an issue's change is, showing it the title only. */
  classifyType(title: string, types: readonly string[]): Promise<TypeAnswer>;
  /**
   * Fetches the base branch and the selected issues' branches on the host, once,
   * before any sandbox opens: new branches fork from the base's tip, and a
   * sandbox's worktree reuse finds its branch already fetched. Brings the
   * dependencies new sandboxes start with up to date with the base.
   */
  prepareBase(branches: readonly string[]): Promise<void>;
  /**
   * Creates a spec branch from origin/develop and pushes it, unless origin has
   * it already, then fetches it so tickets can fork from it. Call after prepareBase.
   */
  ensureSpecBranch(branch: string): Promise<void>;
  /** Creates the sandbox for `branch`, forked from origin/`base`, or reuses its worktree. */
  open(branch: string, base: string): Promise<IssueSandbox>;
  /** Creates the merger's sandbox on the spec branch `branch`. */
  openSpec(branch: string): Promise<MergerSandbox>;
  /** True when every commit of `branch` is in `into`. */
  isMerged(branch: string, into: string): Promise<boolean>;
  /**
   * The oldest merge commit on `into` that brings in `branch`'s head, or undefined
   * when no merge commit does (a fast-forward, or a branch never merged).
   */
  mergeCommitOf(branch: string, into: string): Promise<string | undefined>;
  /** The commit `branch` points at. */
  commitOf(branch: string): Promise<string>;
  /** The commit origin's `branch` points at, or undefined when origin has no such branch. */
  pushedHead(branch: string): Promise<string | undefined>;
  /** The branches on origin, by name. */
  remoteBranches(): Promise<readonly string[]>;
  /** One line per commit of origin's `branch` that origin's `base` lacks, newest first. */
  commitsOn(branch: string, base: string): Promise<string>;
  /** Points local `branch` back at origin's, dropping merges that were not pushed. */
  resetToOrigin(branch: string): Promise<void>;
  /** Deletes `branch` on GitHub if it was pushed, then locally with its worktree. */
  deleteBranch(branch: string): Promise<void>;
  /**
   * Pushes `branch` from the host to the same name on GitHub. The host runs
   * its integrity check first, and the push runs with git hooks off.
   */
  push(branch: string): Promise<void>;
}

/** Token use of one agent iteration, as the agent's session reports it. */
export interface TokenUsage {
  readonly input: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly output: number;
}

/** What one agent call did: which model and effort ran it, and what each iteration used. */
export interface AgentCall {
  readonly model: string;
  /** The reasoning effort, or `default` when the agent's own default applies. */
  readonly effort: string;
  /** One entry per iteration the call ran; null where the agent reports no usage. */
  readonly tokens: readonly (TokenUsage | null)[];
  /** The completion signal the agent emitted, when it signalled that its work is done. */
  readonly completionSignal: string | undefined;
}

/** The PR writer's body, and the call that wrote it. */
export interface WrittenBody {
  readonly body: string;
  readonly call: AgentCall;
}

/** The gate's result: the harness runs it as a plain command, with no model. */
export interface GateResult {
  readonly passed: boolean;
  /** The command, as the PR's Evidence quotes it. */
  readonly command: string;
  readonly exitCode: number;
  /** The end of the command's output: enough to see what failed. */
  readonly output: string;
  readonly durationMs: number;
}

export interface IssueSandbox {
  /**
   * Runs one implementer iteration. The orchestrator runs them one at a time,
   * so it can push the commits each one made before the next starts.
   */
  implementIteration(task: Task): Promise<AgentCall>;
  /** Resumes the implementer's last session for one iteration, with the failed gate. */
  followUp(task: Task, gate: GateResult): Promise<AgentCall>;
  /** Resumes the implementer's last session for one iteration, with CI's failed check. */
  followUpCi(task: Task, ci: CiResult): Promise<AgentCall>;
  /** True when the branch has commits its base branch doesn't. */
  hasWork(): Promise<boolean>;
  review(task: Task): Promise<AgentCall>;
  /** Runs the gate inside the sandbox, against the base it was opened on. A failed gate is a result, not an error. */
  runGate(): Promise<GateResult>;
  /**
   * Returns the PR body the PR writer wrote, from the branch, the gate's result and
   * CI's. Called only once both have passed.
   */
  writePrBody(task: Task, gate: GateResult, ci: CiResult): Promise<WrittenBody>;
  close(): Promise<void>;
}

/** The merger: a sandbox on a spec branch, where a ticket branch is merged in. */
export interface MergerSandbox {
  /** Runs the merger for at most `maxIterations`: it merges the ticket branch into the spec branch. */
  merge(task: MergeTask, maxIterations: number): Promise<AgentCall>;
  /** Resumes the merger's session for one iteration, with the failed after-merge gate. */
  followUp(task: MergeTask, gate: GateResult): Promise<AgentCall>;
  /**
   * Runs the gate on the spec branch, compared with develop: after a ticket's merge,
   * and as the spec gate once all its tickets are merged. The orchestrator names the phase.
   */
  runGate(): Promise<GateResult>;
  /** Resumes the merger's session for one iteration, with the failed spec gate. */
  followUpSpec(spec: SpecTask, gate: GateResult): Promise<AgentCall>;
  /** Resumes the merger's session for one iteration, with the spec PR head's failed CI check. */
  followUpSpecCi(spec: SpecTask, ci: CiResult): Promise<AgentCall>;
  /**
   * Returns the spec PR body the PR writer wrote, from the spec gate's and CI's
   * results and the tickets. Called only once both have passed.
   */
  writeSpecPrBody(
    spec: SpecTask,
    gate: GateResult,
    ci: CiResult,
    tickets: readonly SpecTicket[],
  ): Promise<WrittenBody>;
  close(): Promise<void>;
}

/** The phases a run records: an agent's role, or a check the harness runs. */
export type PhaseName =
  | 'implementer'
  | 'reviewer'
  | 'pr-writer'
  | 'merger'
  | 'gate'
  | 'ci'
  | 'merge-gate'
  | 'spec-gate'
  | 'type-classifier';

/**
 * How a phase ended. An agent: `done` (it signalled completion, or it has no such
 * signal), `incomplete` (it did not). A gate: `passed` or `failed`. CI: `green`,
 * `red` or `unknown`. The type classifier: the branch type it chose, or `no-type`
 * when its answer is none. Any phase whose port threw: `error`.
 */
export type PhaseOutcome =
  | 'done'
  | 'incomplete'
  | 'passed'
  | 'failed'
  | 'green'
  | 'red'
  | 'unknown'
  | 'error'
  | 'no-type'
  | BranchType;

/**
 * A phase that continues work another phase started. `resume`: the implementer's
 * or merger's session continues with a failed check. `hand-over`: the phase takes
 * the branch on from the one before.
 */
export interface PhaseDecision {
  readonly action: 'resume' | 'hand-over';
  readonly reason: string;
}

/**
 * One phase of one issue's work: an agent call or a check. Its model and effort
 * are null for a check, which runs no model.
 */
export interface PhaseRecord {
  readonly kind: 'phase';
  /** The issue whose work the phase is part of: for a ticket, the ticket. */
  readonly issue: number;
  readonly phase: PhaseName;
  /**
   * The issue's own branch: its standalone branch, or its ticket branch. Null for
   * the type classifier, which runs before a branch is chosen.
   */
  readonly branch: string | null;
  /** For a spec ticket: the spec branch it is built on and merged into. */
  readonly specBranch?: string;
  /** 1 for the first gate, CI check, after-merge gate or spec gate of the issue in this run, then 2, 3, ... */
  readonly pass?: number;
  readonly model: string | null;
  readonly effort: string | null;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly durationMs: number;
  /** Agent iterations the call ran; 0 for a check. */
  readonly iterations: number;
  /** Token use of each iteration, in order; null where the agent reports none. */
  readonly tokens: readonly (TokenUsage | null)[];
  /** The completion signal the agent emitted, or null. */
  readonly completionSignal: string | null;
  readonly decision: PhaseDecision | null;
  readonly outcome: PhaseOutcome;
  /** The reason or detail: a gate's exit code, CI's conclusion, or an error's message. */
  readonly detail: string;
  /** The gate's and the after-merge gate's command, and its exit code. */
  readonly command?: string;
  readonly exitCode?: number;
  /** For a gate or CI check: the implementer's iterations so far in this run, against the cap. */
  readonly implementerIterations?: number;
  /** For an after-merge gate: the merger's iterations so far for the ticket, against the cap. */
  readonly mergerIterations?: number;
  /** For a CI check: the commit CI checked. */
  readonly head?: string;
}

export type RunRecord =
  | { readonly kind: 'preflight'; readonly problems: readonly string[] }
  | { readonly kind: 'skip'; readonly issue: number; readonly reason: string }
  | {
      readonly kind: 'select';
      readonly issue: number;
      readonly branch: string;
      readonly typeFrom: TypeSource;
      /** For a ticket: the spec branch it is built on and merged into. */
      readonly specBranch?: string;
    }
  | PhaseRecord
  | {
      /** One line of an agent's stream: its text, or a tool it called. */
      readonly kind: 'agent-event';
      readonly issue: number;
      readonly phase: PhaseName;
      readonly iteration: number;
      readonly event: 'text' | 'toolCall';
      readonly detail: string;
    }
  | {
      readonly kind: 'spec-pr';
      readonly spec: number;
      readonly branch: string;
      readonly action: 'opened' | 'updated' | 'failed';
      /** The PR's URL, or why it could not be written. */
      readonly detail: string;
    }
  | {
      /** How a spec's finish ended: marked ready, left a draft with the reason, or failed. */
      readonly kind: 'spec-finish';
      readonly spec: number;
      readonly branch: string;
      readonly action: 'ready' | 'draft' | 'failed';
      /** The PR's URL once ready, or why it stays a draft or failed. */
      readonly detail: string;
    }
  | {
      /** A cycle of the run starts, with the issues it works. */
      readonly kind: 'cycle';
      readonly cycle: number;
      readonly cap: number;
      readonly issues: readonly number[];
    }
  | {
      /** The run stops cycling, and why: the cap, no ready issue, an agent error or manual mode. */
      readonly kind: 'cycle-stop';
      readonly cycles: number;
      readonly cap: number;
      readonly reason: string;
    }
  | {
      /** The run's summary comment on a PR it touched. */
      readonly kind: 'pr-summary';
      readonly pr: string;
      readonly action: 'posted' | 'failed';
      /** The comment's failure, or the PR's URL once posted. */
      readonly detail: string;
    }
  | {
      /** The run's summary comment on an issue, which has no PR to post on. */
      readonly kind: 'issue-summary';
      readonly issue: number;
      readonly action: 'posted' | 'failed';
      /** The comment's failure, or the issue's number once posted. */
      readonly detail: string;
    }
  | {
      /** A failed issue or ticket is handed to a human after the configured number of failed runs. */
      readonly kind: 'hand-over';
      readonly issue: number;
      /** The failed runs counted from the PR's summaries, this one included. */
      readonly attempts: number;
      readonly action: 'handed-over' | 'failed';
      /** Why it was handed over, or why the hand-over could not be written. */
      readonly detail: string;
    }
  | {
      readonly kind: 'outcome';
      readonly issue: number;
      readonly branch: string;
      readonly outcome: Outcome;
      readonly detail: string;
      /** For a published PR or a merged ticket: whether its gate passed. */
      readonly gatePassed?: boolean;
    };

export interface RunLog {
  append(record: RunRecord): void | Promise<void>;
  /** Where the log is written, when it is a file: a hand-over's comment links it. */
  readonly path?: string;
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** The frontier picks the work, or the maintainer names it (manual mode). */
export type RunMode =
  | { readonly kind: 'frontier' }
  | { readonly kind: 'manual'; readonly issues: readonly number[]; readonly type: string };

/** The numbers with repeats removed, each at its first place, and the repeated ones in first-seen order. */
export const firstSeen = (numbers: readonly number[]): { issues: number[]; repeated: number[] } => {
  const seen = new Set<number>();
  const repeated = new Set<number>();
  const issues: number[] = [];
  for (const number of numbers) {
    if (seen.has(number)) {
      repeated.add(number);
      continue;
    }
    seen.add(number);
    issues.push(number);
  }
  return { issues, repeated: [...repeated] };
};

/** Runaway and resource limits of a run. */
export interface RunLimits {
  /** Implementer iterations per issue per run, gate follow-ups included. */
  readonly implementerIterations: number;
  /** Merger iterations per ticket per run, after-merge gate follow-ups included. */
  readonly mergerIterations: number;
  /** Issue sandboxes that run at once. */
  readonly parallelSandboxes: number;
  /**
   * Cycles down the ticket graph per run: after a cycle's merges, the frontier is
   * read again and the tickets they unblocked start. 1 works only the frontier at
   * the run's start.
   */
  readonly cycles: number;
  /**
   * Failed runs an issue or ticket may have, counted from its PR's run summaries.
   * The run that makes the last one hands it to a human (frontier runs only).
   */
  readonly failedAttempts: number;
}

export const DEFAULT_LIMITS: RunLimits = {
  implementerIterations: 5,
  mergerIterations: 3,
  parallelSandboxes: 2,
  cycles: 1,
  failedAttempts: 3,
};

export interface RunOptions {
  readonly mode: RunMode;
  /** Names an independent attempt with its own branch and PR, e.g. `v2`. */
  readonly variant?: string | undefined;
  readonly lock: RunLock;
  readonly tracker: Tracker;
  readonly sandboxes: Sandboxes;
  readonly preflight: Preflight;
  readonly runLog: RunLog;
  /** Defaults to DEFAULT_LIMITS. */
  readonly limits?: Partial<RunLimits> | undefined;
  /** Progress lines for the person watching the run. */
  readonly print?: (line: string) => void;
  /** The phases' clock. Defaults to the current time. */
  readonly now?: () => Date;
}

/** `branch`: the type of the Sandcastle branch the issue already has on origin. */
type TypeSource = 'label' | 'classifier' | 'manual' | 'branch';
/**
 * `draft`: the PR is open but stays a draft, with the reason in `detail`.
 * `interrupted`: an agent error stopped the issue, or the run halted before it
 * started; its branch and draft PR stay, and the run fails. Not a failed attempt.
 */
type Outcome =
  'opened-pr' | 'updated-pr' | 'draft' | 'merged' | 'no-commits' | 'failed' | 'interrupted';

/** Outcomes that count as a failed attempt in the run summaries. */
const FAILED_ATTEMPT_OUTCOMES: readonly string[] = ['failed', 'draft'];

/** Thrown where the run launches no more work: an agent error stopped the run. */
class Halted extends Error {
  constructor() {
    super('an agent error elsewhere in the run stopped it before this step');
  }
}

/** A spec: the branch its tickets are built on and merged into. */
interface Spec {
  readonly number: number;
  readonly title: string;
  readonly branch: string;
}

interface Selected {
  readonly issue: TrackedIssue;
  readonly branch: string;
  /** Set for a ticket of an open spec. */
  readonly spec: Spec | undefined;
  /** True when the branch is on origin already: the work continues on it. */
  readonly continuing: boolean;
  /** For a continuing branch: what the earlier run left, read once its branch is fetched. */
  readonly previous?: PreviousWork;
}

/**
 * What an issue's sandbox produced: the last gate's result. A standalone issue
 * is ready when `body` (the PR writer's) is set; otherwise `draftReason` says
 * why its PR stays a draft. A ticket has neither. `prOpened` is set when this
 * run opened the issue's draft PR.
 */
interface Worked {
  readonly gate: GateResult;
  readonly body: string | undefined;
  readonly draftReason: string | undefined;
  readonly prOpened: boolean;
}

interface Published {
  readonly outcome: Outcome;
  readonly detail: string;
}

type MergeOutcome =
  | {
      readonly merged: true;
      readonly commit: string;
      readonly specPr: boolean;
      /** The spec this merge closed and finished, which the summary carries. */
      readonly specFinished?: Spec;
    }
  | { readonly merged: false; readonly reason: string };

/** Every Sandcastle PR targets, and every branch forks from, this branch. */
export const BASE_BRANCH = 'develop';

const TYPE_LABEL = /^type:(.+)$/;

const isBranchType = (type: string | undefined): boolean =>
  type !== undefined && BRANCH_TYPES.includes(type);

type TypeChoice =
  | { readonly ok: true; readonly type: string; readonly from: TypeSource }
  | { readonly ok: false; readonly reason: string; readonly error: boolean };

/**
 * A `type:<type>` label with one of the branch policy's types wins; two that
 * disagree skip the issue. Otherwise `classify` asks a model for the type of the
 * issue's title alone, and an answer that is not a type skips the issue. A
 * classifier that throws skips it too, and fails the run.
 */
const chooseType = async (
  issue: TrackedIssue,
  classify: (title: string) => Promise<string>,
): Promise<TypeChoice> => {
  const labelled = [
    ...new Set(
      issue.labels.flatMap((label) => {
        const type = TYPE_LABEL.exec(label)?.[1];
        return type !== undefined && isBranchType(type) ? [type] : [];
      }),
    ),
  ];
  if (labelled.length > 1) {
    return {
      ok: false,
      reason: `more than one type label: ${labelled.map((type) => `type:${type}`).join(', ')}`,
      error: false,
    };
  }
  if (labelled[0] !== undefined) return { ok: true, type: labelled[0], from: 'label' };
  let answer: string;
  try {
    answer = (await classify(issue.title)).trim();
  } catch (error) {
    return { ok: false, reason: `the type classifier failed: ${String(error)}`, error: true };
  }
  if (isBranchType(answer)) return { ok: true, type: answer, from: 'classifier' };
  return {
    ok: false,
    reason: `the type classifier answered "${answer.slice(0, 40)}", not a branch type`,
    error: false,
  };
};

// Security: this repo is public, so anyone can open an issue. Only issues these
// authors opened are worked, in the frontier and in manual mode. The prompts
// apply the same rule to the text they show an agent.
const TRUSTED_ASSOCIATIONS = ['OWNER', 'MEMBER', 'COLLABORATOR'];
const TRUSTED_BOTS = ['findeg-claude', 'findeg-codex'];
const UNTRUSTED_AUTHOR = "not opened by a maintainer or one of the repo's bots";

const isTrusted = (author: IssueAuthor | null): boolean =>
  author !== null &&
  (TRUSTED_ASSOCIATIONS.includes(author.association) ||
    (author.isBot && TRUSTED_BOTS.includes(author.login)));

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** The comment a hand-over posts on the issue: why it stops, and the run log it ends on. */
const handOverComment = (attempts: number, lastFailure: string, log: string | undefined): string =>
  [
    `Sandcastle has failed on this issue in ${plural(attempts, 'run')}, so it is handed to a human: \`ready-for-agent\` is replaced by \`ready-for-human\`.`,
    '',
    `Last failure: ${lastFailure}`,
    '',
    `Last run log: ${log === undefined ? 'not written to a file' : `\`${log}\``}`,
  ].join('\n');

// A spec is never picked: its sub-issues are, as tickets on its spec branch.
const SPEC_REASON = 'a spec: its sub-issues are worked as tickets';

/** The Sandcastle branch names an issue (or spec) of this number can have, one per type. */
const sandcastleBranchesOf = (number: number, suffix: string): readonly string[] =>
  BRANCH_TYPES.map((type: string) => `${type}/${number}-sandcastle${suffix}`);

/**
 * Why an issue is not on the frontier, or undefined when it is. An open PR that
 * closes it keeps it off, except the issue's own Sandcastle draft: that PR's
 * branch is resumed. Its own PR that is ready for review is done, so it stays off.
 */
const frontierSkipReason = (issue: TrackedIssue, suffix: string): string | undefined => {
  if (!isTrusted(issue.author)) return UNTRUSTED_AUTHOR;
  if (issue.state === 'CLOSED') return 'already closed';
  if (issue.openBlockers > 0) return `blocked by ${plural(issue.openBlockers, 'open issue')}`;
  if (issue.subIssues.total > 0) return SPEC_REASON;
  if (issue.assignees > 0) return 'assigned';
  const own = sandcastleBranchesOf(issue.number, suffix);
  for (const pr of issue.closingPrs) {
    if (pr.state !== 'OPEN') continue;
    if (!own.includes(pr.head)) return `open PR #${pr.number} closes it`;
    if (!pr.draft) return `its PR #${pr.number} is ready for review`;
  }
  return undefined;
};

const resolveLimits = (overrides: Partial<RunLimits> = {}): RunLimits => {
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error(`The ${name} limit must be a positive integer, not ${String(value)}.`);
    }
  }
  return limits;
};

/**
 * Runs `work` on every item, at most `limit` at a time, and settles each like
 * Promise.allSettled, in the items' order.
 */
const settleEach = async <T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> => {
  const settled: PromiseSettledResult<R>[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      try {
        settled[index] = { status: 'fulfilled', value: await work(items[index] as T) };
      } catch (reason) {
        settled[index] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return settled;
};

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The type classifier's phase facts: its answer's type as the outcome, or
 * `no-type` with the reason when the answer is not a branch type.
 */
const typeFacts = ({ answer, call }: TypeAnswer): PhaseFacts => {
  const type = answer.trim();
  if (isBranchType(type)) return { outcome: type, detail: '', call };
  return {
    outcome: 'no-type',
    detail: `answered "${type.slice(0, 40)}", not a branch type`,
    call,
  };
};

/** A phase's record before its port runs: everything but what the port returned. */
type PhaseStart = Omit<
  PhaseRecord,
  | 'kind'
  | 'model'
  | 'effort'
  | 'startedAt'
  | 'endedAt'
  | 'durationMs'
  | 'iterations'
  | 'tokens'
  | 'completionSignal'
  | 'outcome'
  | 'detail'
  | 'command'
  | 'exitCode'
  | 'head'
>;

/** What a phase's port returned, as its record needs it. */
interface PhaseFacts {
  readonly outcome: PhaseOutcome;
  readonly detail: string;
  /** For an agent phase: the call it made. */
  readonly call?: AgentCall;
  /** For a gate or CI check: its command and exit code, or the commit it checked. */
  readonly check?: Pick<PhaseRecord, 'command' | 'exitCode' | 'head'>;
}

// An agent phase is done when its call signalled completion (the implementer
// signals it; the other roles' calls are done when they return).
const agentFacts = (call: AgentCall, outcome: PhaseOutcome = 'done'): PhaseFacts => ({
  outcome,
  detail: '',
  call,
});

const implementerFacts = (call: AgentCall): PhaseFacts =>
  agentFacts(call, call.completionSignal === undefined ? 'incomplete' : 'done');

const gateFacts = (gate: GateResult): PhaseFacts => ({
  outcome: gate.passed ? 'passed' : 'failed',
  detail: `exit ${gate.exitCode}`,
  check: { command: gate.command, exitCode: gate.exitCode },
});

const ciFacts =
  (head: string) =>
  (ci: CiResult): PhaseFacts => ({ outcome: ci.state, detail: ci.conclusion, check: { head } });

/** A spec's branch, or why its tickets cannot be worked. */
type SpecChoice =
  | { readonly ok: true; readonly spec: Spec | undefined }
  | { readonly ok: false; readonly reason: string; readonly error: boolean };

// The merge commit a ticket's closing comment names, "Merged into <spec branch> at <sha>.",
// newest first. Undefined when no such comment is there.
const closedAt = (comments: readonly string[], specBranch: string): string | undefined => {
  const prefix = `Merged into ${specBranch} at `;
  for (const comment of [...comments].reverse()) {
    const text = comment.trim();
    if (text.startsWith(prefix) && text.endsWith('.')) return text.slice(prefix.length, -1);
  }
  return undefined;
};

// A GitHub closing keyword (close, fix or resolve, in any case), with its optional colon, and
// an optional `owner/repo` before the `#`.
const CLOSING_PREFIX = String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:[\w.-]+\/[\w.-]+)?`;

// The issues a PR body's closing keywords (`Closes #n`, `Fixes #n`, `resolves owner/repo#n`)
// name, as written.
const closingReferences = (body: string): string[] =>
  [...body.matchAll(new RegExp(`${CLOSING_PREFIX}(#\\d+)`, 'gi'))].map((match) => match[1] ?? '');

// Whether a PR body closes issue `number`. `#n0` is another issue.
const closesIssue = (body: string, number: number): boolean =>
  closingReferences(body).includes(`#${number}`);

// The first reference a PR body closes other than issue `number`: merging the PR would close
// that issue too.
const closesOtherIssue = (body: string, number: number): string | undefined =>
  closingReferences(body).find((reference) => reference !== `#${number}`);

// Text as a PR body holds it, with each closing keyword's `#` escaped: it renders as written,
// and GitHub does not read a closing keyword from it. Issue titles, written by anyone, go through this.
const neutraliseClosingKeywords = (text: string): string =>
  text.replace(new RegExp(`(${CLOSING_PREFIX})#(\\d+)`, 'gi'), '$1\\#$2');

// What a spec PR's body does not name: each ticket, and its merge commit when its closing
// comment gives one. A ticket closed another way (by its own PR before the spec branch
// existed, or by hand) has no merge commit to name, so only its number is required.
// Undefined when the body names everything required, else why the PR stays a draft.
const missingFromSpecBody = (body: string, tickets: readonly SpecTicket[]): string | undefined => {
  const missing = tickets.flatMap((ticket) => {
    const unlisted = !new RegExp(`#${ticket.number}(?!\\d)`).test(body);
    const uncommitted = ticket.mergeCommit !== undefined && !body.includes(ticket.mergeCommit);
    if (unlisted && uncommitted) return [`#${ticket.number} and its merge commit`];
    if (unlisted) return [`#${ticket.number}`];
    if (uncommitted) return [`the merge commit of #${ticket.number}`];
    return [];
  });
  return missing.length === 0 ? undefined : `the spec PR body does not name ${missing.join(', ')}`;
};

export const runSandcastle = async (options: RunOptions): Promise<{ exitCode: number }> => {
  const print = options.print ?? console.log;
  const limits = resolveLimits(options.limits);
  // Before anything else: a second run stops here, having touched nothing.
  const lock = await options.lock.acquire();
  if (!lock.acquired) {
    print(`  ${lock.message}`);
    print('Stopped before the tracker or any branch was touched.');
    return { exitCode: 1 };
  }
  try {
    return await runLocked(options, limits, print);
  } finally {
    await lock.release();
  }
};

const runLocked = async (
  { mode, variant, tracker, sandboxes, preflight, runLog, now = () => new Date() }: RunOptions,
  limits: RunLimits,
  print: (line: string) => void,
): Promise<{ exitCode: number }> => {
  // Before the tracker is read or any sandbox opens: a run that cannot work
  // stops here, with every failed check printed.
  const problems = await preflight.check();
  if (problems.length > 0) {
    for (const problem of problems) print(`  preflight: ${problem}`);
    print('Preflight failed. No sandbox was started.');
    await runLog.append({ kind: 'preflight', problems });
    return { exitCode: 1 };
  }
  // The issues the current cycle selected. Each cycle reassigns it.
  let selected: Selected[] = [];
  // The specs a manual run names: finished, never worked as issues.
  const namedSpecs: TrackedIssue[] = [];
  // The specs a ticket was merged into this run: each is finished, or stays so, by that merge.
  const mergedSpecs = new Set<number>();
  // The specs a ticket's merge finished in this run, in the order they finished.
  const finishedByMerge: Spec[] = [];
  let failed = 0;
  // Phases whose port threw: an agent error stops the run cycling, and the run
  // launches no more work. The issues they belong to are interrupted, not failed.
  let phaseErrors = 0;
  const erroredIssues = new Set<number>();
  const haltedIssues = new Set<number>();
  // Throws, and marks the issue halted, once an agent error has stopped the run.
  const guard = (issue: number) => {
    if (phaseErrors === 0) return;
    haltedIssues.add(issue);
    throw new Halted();
  };
  const interrupted = (issue: number) => erroredIssues.has(issue) || haltedIssues.has(issue);
  // The Sandcastle branches on origin, read at each cycle's start: an issue or spec
  // that has one continues on it, whatever type it was chosen by.
  let remoteBranches: readonly string[] = [];
  const variantSuffix = variant ? `-${variant}` : '';
  const existingBranch = (number: number, suffix: string): string | undefined =>
    sandcastleBranchesOf(number, suffix).find((branch) => remoteBranches.includes(branch));
  const skip = async (issue: number, reason: string) => {
    print(`  skip #${issue}: ${reason}`);
    await runLog.append({ kind: 'skip', issue, reason });
  };
  const select = async (
    issue: TrackedIssue,
    branch: string,
    typeFrom: TypeSource,
    spec: Spec | undefined,
    continuing: boolean,
  ) => {
    const via = spec === undefined ? '' : `, ticket of #${spec.number} on ${spec.branch}`;
    const verb = continuing ? 'resume' : 'run';
    print(`  ${verb}  #${issue.number}: ${issue.title} → ${branch} (type from ${typeFrom}${via})`);
    await runLog.append({
      kind: 'select',
      issue: issue.number,
      branch,
      typeFrom,
      ...(spec === undefined ? {} : { specBranch: spec.branch }),
    });
    selected.push({ issue, branch, spec, continuing });
  };

  // A spec's branch takes its type the way an issue's does, unless it has one on
  // origin already. Each spec is looked up once per run, however many of its
  // tickets are selected.
  const specs = new Map<number, SpecChoice>();
  const specBranchFor = async (number: number): Promise<SpecChoice> => {
    const spec = await tracker.issue(number);
    if (spec === undefined) {
      return { ok: false, reason: `its spec #${number} was not found`, error: false };
    }
    if (!isTrusted(spec.author)) {
      return { ok: false, reason: `its spec #${number} is ${UNTRUSTED_AUTHOR}`, error: false };
    }
    const onOrigin = existingBranch(number, '');
    if (onOrigin !== undefined) {
      return { ok: true, spec: { number, title: spec.title, branch: onOrigin } };
    }
    const type = await chooseType(spec, classifierOf(spec));
    if (!type.ok) {
      return { ok: false, reason: `its spec #${number}: ${type.reason}`, error: type.error };
    }
    return {
      ok: true,
      spec: { number, title: spec.title, branch: `${type.type}/${number}-sandcastle` },
    };
  };
  // A ticket is an issue whose native parent is an open spec. A variant run
  // opens PRs, which a ticket never has.
  const specFor = async (issue: TrackedIssue): Promise<SpecChoice> => {
    const parent = issue.parent;
    if (parent?.state !== 'OPEN') return { ok: true, spec: undefined };
    if (variant) {
      return {
        ok: false,
        reason: 'a variant run opens PRs, and a spec ticket has no PR',
        error: false,
      };
    }
    let choice = specs.get(parent.number);
    if (choice === undefined) {
      choice = await specBranchFor(parent.number);
      specs.set(parent.number, choice);
    }
    return choice;
  };
  // An issue continues on the Sandcastle branch it has on origin, whatever its type;
  // otherwise its type is picked, and its branch is new.
  const selectIssue = async (issue: TrackedIssue, pickType: () => Promise<TypeChoice>) => {
    const spec = await specFor(issue);
    if (!spec.ok) {
      if (spec.error) failed++;
      await skip(issue.number, spec.reason);
      return;
    }
    const onOrigin = existingBranch(issue.number, variantSuffix);
    if (onOrigin !== undefined) {
      await select(issue, onOrigin, 'branch', spec.spec, true);
      return;
    }
    const type = await pickType();
    if (!type.ok) {
      if (type.error) failed++;
      await skip(issue.number, type.reason);
      return;
    }
    const branch = `${type.type}/${issue.number}-sandcastle${variantSuffix}`;
    await select(issue, branch, type.from, spec.spec, false);
  };

  // Issues an earlier cycle of this run selected: a later cycle does not select them again.
  const handled = new Set<number>();
  // One cycle's selection: the named issues in manual mode, else the frontier as it
  // stands, less the issues this run has handled already.
  const selectCycle = async (): Promise<void> => {
    selected = [];
    remoteBranches = await sandboxes.remoteBranches();
    if (mode.kind === 'manual') {
      if (!isBranchType(mode.type)) {
        throw new Error(`The type must be one of ${BRANCH_TYPES.join(', ')}, not "${mode.type}".`);
      }
      const manualType = mode.type;
      // A number named twice is worked once, at its first place in the list.
      const { issues, repeated } = firstSeen(mode.issues);
      if (repeated.length > 0) {
        print(`  repeated issues dropped: ${repeated.map((n) => `#${n}`).join(', ')}`);
      }
      // The maintainer chose these issues, so only the author and state checks apply.
      for (const number of issues) {
        const issue = await tracker.issue(number);
        if (issue === undefined) await skip(number, 'no such issue');
        // A named issue with sub-issues is a spec, never worked as an issue. It is
        // finished once its tickets are all closed; finishSpecs() skips it otherwise.
        else if (issue.subIssues.total > 0) namedSpecs.push(issue);
        else if (issue.state === 'CLOSED') await skip(number, 'already closed');
        else if (!isTrusted(issue.author)) await skip(number, UNTRUSTED_AUTHOR);
        else
          await selectIssue(issue, async () => ({
            ok: true,
            type: manualType,
            from: 'manual',
          }));
      }
      return;
    }
    const candidates = [...(await tracker.readyIssues())]
      .filter((issue) => !handled.has(issue.number))
      .sort((a, b) => a.number - b.number);
    for (const issue of candidates) {
      const reason = frontierSkipReason(issue, variantSuffix);
      if (reason !== undefined) {
        await skip(issue.number, reason);
        continue;
      }
      await selectIssue(issue, () => chooseType(issue, classifierOf(issue)));
    }
  };

  // The PR's title and commit override, from the shared PR-title policy. The
  // body given is kept; the policy's override block follows it.
  const prTitleAndBody = (issueTitle: string, branch: string, body: string) => {
    // A variant's title names it, in the commit override too, so CI's title check passes.
    const suggestion = decidePrTitleSuggestion({
      head: branch,
      // The title is also the body's commit override, so a closing keyword in it is neutralised.
      issueTitle: neutraliseClosingKeywords(variant ? `${issueTitle} (${variant})` : issueTitle),
      commitSubject: undefined,
      currentTitle: undefined,
    });
    if (!suggestion.ok) throw new Error(`No PR title for ${branch}: ${suggestion.reason}`);
    return { title: suggestion.title, body: `${body.trim()}\n\n${suggestion.body}` };
  };

  // Every phase's record: its timing, what its agent used, how it ended. The
  // records of each issue also feed its run summary.
  const phasesOf = new Map<number, PhaseRecord[]>();
  const outcomeOf = new Map<number, { outcome: string; detail: string }>();
  const finishPhase = async (start: PhaseStart, startedAt: Date, facts: PhaseFacts) => {
    const endedAt = now();
    const call = facts.call;
    const record: PhaseRecord = {
      ...start,
      ...facts.check,
      kind: 'phase',
      model: call?.model ?? null,
      effort: call?.effort ?? null,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      durationMs: endedAt.getTime() - startedAt.getTime(),
      iterations: call?.tokens.length ?? 0,
      tokens: call?.tokens ?? [],
      completionSignal: call?.completionSignal ?? null,
      outcome: facts.outcome,
      detail: facts.detail,
    };
    phasesOf.set(start.issue, [...(phasesOf.get(start.issue) ?? []), record]);
    await runLog.append(record);
  };
  // Runs one phase and writes its record. A port that throws is recorded as an
  // `error` phase, and the error goes on to the caller.
  const phase = async <T>(
    start: PhaseStart,
    work: () => Promise<T>,
    facts: (value: T) => PhaseFacts,
  ): Promise<T> => {
    // A phase that has not begun launches nothing once an agent error has stopped
    // the run; a phase already running finishes.
    guard(start.issue);
    const startedAt = now();
    let value: T;
    try {
      value = await work();
    } catch (error) {
      phaseErrors++;
      erroredIssues.add(start.issue);
      await finishPhase(start, startedAt, { outcome: 'error', detail: reasonOf(error) });
      throw error;
    }
    await finishPhase(start, startedAt, facts(value));
    return value;
  };
  // The type classifier's call for an issue (or a spec), recorded as its phase. It
  // runs only where no label or branch gives the type.
  const classifierOf =
    (issue: TrackedIssue) =>
    async (title: string): Promise<string> => {
      const answer = await phase(
        { issue: issue.number, phase: 'type-classifier', branch: null, decision: null },
        () => sandboxes.classifyType(title, BRANCH_TYPES),
        typeFacts,
      );
      return answer.answer;
    };

  // The reason a branch's head is not the one CI checked, or undefined when the local
  // branch and origin both still point at it. CI checks the pushed head, so a head that
  // moved after CI passed is not the head that passed.
  const headDrift = async (branch: string, checked: string): Promise<string | undefined> => {
    const local = await sandboxes.commitOf(branch);
    const pushed = await sandboxes.pushedHead(branch);
    if (local === checked && pushed === checked) return undefined;
    const onOrigin = pushed === undefined ? 'is not on origin' : `at ${pushed} on origin`;
    return `the head moved after CI / Gate checked ${checked}: the branch is at ${local} locally and ${onOrigin}`;
  };

  // The shape the three finishes share: a gate that fails resumes the agent's
  // session, within its cap, and runs again; once it passes, the pushed head is
  // checked by CI when the work has CI, and a red check resumes the session the
  // same way. Every pass is recorded as its own phases. Undefined `checked` means
  // the work has no CI: a ticket, whose gate is its last check.
  const checkLoop = async (plan: ChecksPlan): Promise<ChecksOutcome> => {
    let iterations = plan.iterations;
    const counted = () =>
      plan.agent === 'implementer'
        ? { implementerIterations: iterations }
        : { mergerIterations: iterations };
    // A failed check resumes the agent's session with the reason, then the after-resume step.
    const resume = async (reason: string, followUp: () => Promise<AgentCall>) => {
      const resumed = await phase(
        {
          ...plan.own,
          phase: plan.agent,
          decision: {
            action: 'resume',
            reason: `${reason}: the ${plan.agent} resumes its session`,
          },
        },
        followUp,
        plan.agentFacts,
      );
      iterations += resumed.tokens.length;
      await plan.afterResume?.();
    };
    for (let pass = 1; ; pass++) {
      await plan.beforeGate?.();
      const gate = await phase(
        { ...plan.own, phase: plan.gatePhase, pass, decision: null, ...counted() },
        plan.runGate,
        gateFacts,
      );
      const { exitCode, passed } = gate;
      print(
        `  ${plan.printed} pass ${pass}: ${passed ? 'passed' : `failed (exit ${exitCode})`}, ${iterations}/${plan.cap} ${plan.agent} iterations`,
      );
      if (!passed) {
        if (iterations >= plan.cap) return { gate, iterations, stopped: 'gate' };
        await resume(`the ${plan.gateName} failed (exit ${exitCode})`, () =>
          plan.resumeWithGate(gate),
        );
        continue;
      }
      const ci = plan.ci;
      if (ci === undefined) return { gate, iterations };
      // CI checks the pushed head, so the work is pushed before it runs.
      await ci.publish();
      const head = await sandboxes.commitOf(ci.branch);
      const result = await phase(
        { ...plan.own, phase: 'ci', pass, decision: null, ...counted() },
        () => tracker.ciGate(head),
        ciFacts(head),
      );
      print(
        `  ${ci.printed} pass ${pass}: ${result.state} (${result.conclusion})${result.url ? ` ${result.url}` : ''}`,
      );
      if (result.state === 'red' && iterations < plan.cap) {
        await resume(`CI / Gate is red (${result.conclusion})${ci.where}`, () =>
          ci.resumeWithCi(result),
        );
        continue;
      }
      const checked = { ci: result, head };
      if (result.state !== 'green') return { gate, iterations, stopped: 'ci', checked };
      return { gate, iterations, checked };
    }
  };

  // Implement, then review and gate until the gate passes or the implementer's
  // iterations run out. Undefined when the branch has no commits. Every
  // implementer iteration, and every follow-up, is pushed as it ends. A ticket
  // forks from its spec branch, is gated against it and gets no PR. A standalone
  // issue's passing gate is pushed, and CI checks that head: red CI goes back to
  // the implementer, then the review, the gate and CI run again. The PR writer
  // runs only once the gate and CI both pass.
  const work = async ({ issue, branch, spec, previous }: Selected): Promise<Worked | undefined> => {
    guard(issue.number);
    const task: Task = {
      issue: issue.number,
      title: issue.title,
      branch,
      variant,
      previous,
    };
    const cap = limits.implementerIterations;
    const standalone = spec === undefined;
    const sandbox = await sandboxes.open(branch, spec?.branch ?? BASE_BRANCH);
    const own: IssueBranches = {
      issue: issue.number,
      branch,
      ...(spec === undefined ? {} : { specBranch: spec.branch }),
    };
    let prOpened = false;
    // The commits so far go to GitHub. A standalone issue's first push also
    // opens its draft PR, unless one is open already: one PR per issue.
    const pushProgress = async () => {
      if (!(await sandbox.hasWork())) return;
      await sandboxes.push(branch);
      if (standalone && (await tracker.openPrFor(branch)) === undefined) {
        const { title, body } = prTitleAndBody(issue.title, branch, `Closes #${issue.number}`);
        await tracker.openPr({ head: branch, base: BASE_BRANCH, title, body, draft: true });
        prOpened = true;
      }
    };
    try {
      let iterations = 0;
      let completed = false;
      while (!completed && iterations < cap) {
        const call = await phase(
          { ...own, phase: 'implementer', decision: null },
          () => sandbox.implementIteration(task),
          implementerFacts,
        );
        completed = call.completionSignal !== undefined;
        iterations++;
        await pushProgress();
      }
      if (!(await sandbox.hasWork())) return undefined;
      const checks = await checkLoop({
        own,
        agent: 'implementer',
        iterations,
        cap,
        agentFacts: implementerFacts,
        gatePhase: 'gate',
        gateName: 'gate',
        printed: `gate #${issue.number}`,
        runGate: () => sandbox.runGate(),
        resumeWithGate: (gate) => sandbox.followUp(task, gate),
        beforeGate: async () => {
          await phase(
            { ...own, phase: 'reviewer', decision: null },
            () => sandbox.review(task),
            (call) => agentFacts(call),
          );
        },
        afterResume: pushProgress,
        ci: standalone
          ? {
              branch,
              printed: `ci #${issue.number}`,
              where: '',
              publish: pushProgress,
              resumeWithCi: (ci) => sandbox.followUpCi(task, ci),
            }
          : undefined,
      });
      const { gate } = checks;
      if (checks.stopped === 'gate') {
        return {
          gate,
          body: undefined,
          draftReason: standalone ? `its gate failed (exit ${gate.exitCode})` : undefined,
          prOpened,
        };
      }
      // A ticket's gate is its last check: the merger takes it from here.
      if (checks.checked === undefined) {
        return { gate, body: undefined, draftReason: undefined, prOpened };
      }
      const { ci, head } = checks.checked;
      if (checks.stopped === 'ci') {
        return {
          gate,
          body: undefined,
          draftReason: `CI / Gate is ${ci.state} (${ci.conclusion})`,
          prOpened,
        };
      }
      const written = await phase(
        {
          ...own,
          phase: 'pr-writer',
          decision: {
            action: 'hand-over',
            reason: 'the gate and CI passed: the PR writer writes the body',
          },
        },
        () => sandbox.writePrBody(task, gate, ci),
        (written) => agentFacts(written.call),
      );
      // The PR is marked ready only on the head CI checked, pushed and local alike.
      const drift = await headDrift(branch, head);
      if (drift !== undefined) return { gate, body: undefined, draftReason: drift, prOpened };
      // Without the closing line, merging the PR would leave the issue open.
      if (!closesIssue(written.body, issue.number)) {
        return {
          gate,
          body: undefined,
          draftReason: `the PR body has no "Closes #${issue.number}" line`,
          prOpened,
        };
      }
      const other = closesOtherIssue(written.body, issue.number);
      if (other !== undefined) {
        return {
          gate,
          body: undefined,
          draftReason: `the PR body closes ${other}, which is not #${issue.number}`,
          prOpened,
        };
      }
      return { gate, body: written.body, draftReason: undefined, prOpened };
    } finally {
      await sandbox.close();
    }
  };

  // The merger merges a ticket into its spec branch, then the after-merge gate
  // runs on that branch; a failed gate goes back to the merger. Returns the spec
  // branch's commit, and the merger's iterations so far, once the gate passes.
  const mergeAfterGate = async (
    task: MergeTask,
    merger: MergerSandbox,
  ): Promise<{ commit: string; iterations: number }> => {
    const own: IssueBranches = {
      issue: task.issue,
      branch: task.ticketBranch,
      specBranch: task.specBranch,
    };
    const cap = limits.mergerIterations;
    const merge = await phase(
      {
        ...own,
        phase: 'merger',
        decision: {
          action: 'hand-over',
          reason: "the ticket's gate passed: the merger merges it into the spec branch",
        },
      },
      () => merger.merge(task, cap),
      (call) => agentFacts(call),
    );
    // The check is not the merger's error: a merge that did not land is a failed attempt.
    if (!(await sandboxes.isMerged(task.ticketBranch, task.specBranch))) {
      throw new Error(`the merger did not merge ${task.ticketBranch} into ${task.specBranch}`);
    }
    const checks = await checkLoop({
      own,
      agent: 'merger',
      iterations: merge.tokens.length,
      cap,
      agentFacts,
      gatePhase: 'merge-gate',
      gateName: 'after-merge gate',
      printed: `merge #${task.issue}`,
      runGate: () => merger.runGate(),
      resumeWithGate: (gate) => merger.followUp(task, gate),
      ci: undefined,
    });
    if (checks.stopped === 'gate') {
      throw new Error(
        `the after-merge gate still failed (exit ${checks.gate.exitCode}) at the merger's cap of ${cap} iterations`,
      );
    }
    return { commit: await sandboxes.commitOf(task.specBranch), iterations: checks.iterations };
  };

  // Merges a ticket whose gate passed into its spec branch, pushes the spec
  // branch, closes the ticket at the merge commit and writes the spec's PR. If
  // that closes the spec's last open ticket, the same merger finishes the spec
  // under the spec's own record, so its session takes the follow-ups. A failure
  // before the push resets the spec branch, so nothing unpublished stays behind;
  // the ticket stays open for the next run.
  const mergeTicket = async (
    { issue, branch }: Selected,
    spec: Spec,
    gate: GateResult,
  ): Promise<MergeOutcome> => {
    mergedSpecs.add(spec.number);
    if (!gate.passed) {
      return {
        merged: false,
        reason: `its gate failed (exit ${gate.exitCode}), so it was not merged into ${spec.branch}`,
      };
    }
    const undoMerge = async () => {
      try {
        await sandboxes.resetToOrigin(spec.branch);
      } catch (error) {
        print(`  could not reset ${spec.branch}: ${reasonOf(error)}`);
      }
    };
    const task: MergeTask = {
      issue: issue.number,
      title: issue.title,
      ticketBranch: branch,
      specBranch: spec.branch,
    };
    const own: IssueBranches = { issue: issue.number, branch, specBranch: spec.branch };
    // No merger opens once an agent error has stopped the run.
    if (phaseErrors > 0) {
      haltedIssues.add(issue.number);
      return {
        merged: false,
        reason: `not merged into ${spec.branch}: an agent error elsewhere in the run stopped it`,
      };
    }
    let merger: MergerSandbox;
    try {
      merger = await sandboxes.openSpec(spec.branch);
    } catch (error) {
      await undoMerge();
      return { merged: false, reason: `merge into ${spec.branch} failed: ${reasonOf(error)}` };
    }
    let merged: { commit: string; iterations: number };
    try {
      merged = await mergeAfterGate(task, merger);
    } catch (error) {
      await merger.close();
      await undoMerge();
      return { merged: false, reason: `merge into ${spec.branch} failed: ${reasonOf(error)}` };
    }
    try {
      await sandboxes.push(spec.branch);
    } catch (error) {
      await merger.close();
      await undoMerge();
      return { merged: false, reason: `pushing ${spec.branch} failed: ${reasonOf(error)}` };
    }
    try {
      await tracker.closeIssue(issue.number, `Merged into ${spec.branch} at ${merged.commit}.`);
    } catch (error) {
      await merger.close();
      return {
        merged: false,
        reason: `merged into ${spec.branch} at ${merged.commit} and pushed, but closing the issue failed: ${reasonOf(error)}`,
      };
    }
    const specPr = await publishSpec(spec);
    const finished = specPr && (await finishSpec(merger, spec, merged.iterations));
    await merger.close();
    try {
      await sandboxes.deleteBranch(branch);
    } catch (error) {
      print(`  could not delete ${branch}: ${reasonOf(error)}`);
    }
    return {
      merged: true,
      commit: merged.commit,
      specPr,
      ...(finished ? { specFinished: spec } : {}),
    };
  };

  // A ticket whose branch is already on its spec branch: an earlier run merged it,
  // and its close failed. No agent runs. It is closed at the merge commit that
  // brought it in (the spec's head when that cannot be told), its branch is deleted,
  // and its spec's PR and finish follow as after a merge.
  const reconcileTicket = async (
    { issue, branch }: Selected,
    spec: Spec,
  ): Promise<MergeOutcome> => {
    mergedSpecs.add(spec.number);
    const commit =
      (await sandboxes.mergeCommitOf(branch, spec.branch)) ??
      (await sandboxes.commitOf(spec.branch));
    try {
      await tracker.closeIssue(issue.number, `Merged into ${spec.branch} at ${commit}.`);
    } catch (error) {
      return {
        merged: false,
        reason: `${branch} is already on ${spec.branch}, but closing the issue failed: ${reasonOf(error)}`,
      };
    }
    const specPr = await publishSpec(spec);
    const finished = specPr && (await finishIfLast(spec));
    try {
      await sandboxes.deleteBranch(branch);
    } catch (error) {
      print(`  could not delete ${branch}: ${reasonOf(error)}`);
    }
    return { merged: true, commit, specPr, ...(finished ? { specFinished: spec } : {}) };
  };
  // Finishes a spec once all its tickets are closed, under a merger opened for it.
  // False when a ticket is still open, or nothing was finished; a merger that cannot
  // open leaves the spec to a later run.
  const finishIfLast = async (spec: Spec): Promise<boolean> => {
    if (phaseErrors > 0) return false;
    const subs = await tracker.subIssues(spec.number);
    if (!subs.every((ticket) => ticket.state === 'CLOSED')) return false;
    let merger: MergerSandbox;
    try {
      merger = await sandboxes.openSpec(spec.branch);
    } catch (error) {
      print(`  ✗ spec #${spec.number}: could not open ${spec.branch}: ${reasonOf(error)}`);
      return false;
    }
    try {
      return await finishSpec(merger, spec, 0);
    } finally {
      await merger.close();
    }
  };

  // A spec's draft PR, from its branch to develop: opened by its first merged
  // ticket, and its body (`Closes #<spec>` and the ticket list, with each
  // ticket's state) rewritten after every later merge. One PR per spec: an open
  // PR for the spec branch is updated, never duplicated.
  const specPrBody = (spec: Spec, tickets: readonly SubIssue[]): string => {
    const lines = tickets.map((ticket) => {
      const closed = ticket.state === 'CLOSED';
      const title = neutraliseClosingKeywords(ticket.title);
      return `- [${closed ? 'x' : ' '}] #${ticket.number} ${title}: ${closed ? 'closed' : 'open'}`;
    });
    return [`Closes #${spec.number}`, '', '## Tickets', '', ...lines].join('\n');
  };
  const writeSpecPr = async (
    spec: Spec,
  ): Promise<{ action: 'opened' | 'updated'; url: string }> => {
    const tickets = await tracker.subIssues(spec.number);
    const { title, body } = prTitleAndBody(spec.title, spec.branch, specPrBody(spec, tickets));
    const existing = await tracker.openPrFor(spec.branch);
    if (existing !== undefined) {
      await tracker.updatePrBody(existing, body);
      return { action: 'updated', url: existing };
    }
    const url = await tracker.openPr({
      head: spec.branch,
      base: BASE_BRANCH,
      title,
      body,
      draft: true,
    });
    return { action: 'opened', url };
  };
  // Called after a ticket merges. A failure is recorded and fails the run; the
  // ticket itself stays merged and closed.
  const publishSpec = async (spec: Spec): Promise<boolean> => {
    const log = (action: 'opened' | 'updated' | 'failed', detail: string) =>
      runLog.append({ kind: 'spec-pr', spec: spec.number, branch: spec.branch, action, detail });
    try {
      const { action, url } = await writeSpecPr(spec);
      print(
        `  spec #${spec.number}: ${action === 'opened' ? 'draft PR opened' : 'PR updated'} ${url}`,
      );
      await log(action, url);
      return true;
    } catch (error) {
      print(`  ✗ spec #${spec.number}: could not write its PR: ${reasonOf(error)}`);
      await log('failed', reasonOf(error));
      return false;
    }
  };

  // A spec's finish, as the run log records it: marked ready, left a draft, or failed.
  // It is also the spec's outcome in this run's summary, as an issue's is.
  const logFinish = (spec: Spec, action: 'ready' | 'draft' | 'failed', detail: string) => {
    outcomeOf.set(spec.number, { outcome: action, detail });
    return runLog.append({
      kind: 'spec-finish',
      spec: spec.number,
      branch: spec.branch,
      action,
      detail,
    });
  };

  // A spec's tickets as its PR body names them: each with the merge commit that
  // closed it on the spec branch, read from its closing comment.
  const specTicketsOf = async (
    specBranch: string,
    subs: readonly SubIssue[],
  ): Promise<SpecTicket[]> => {
    const tickets: SpecTicket[] = [];
    for (const ticket of subs) {
      tickets.push({
        number: ticket.number,
        title: ticket.title,
        mergeCommit: closedAt(await tracker.issueComments(ticket.number), specBranch),
      });
    }
    return tickets;
  };

  // Finishes a spec once every one of its tickets is closed, from the merger that
  // merged the last one, or from the merger a later run opens for it. The spec gate
  // runs on the spec branch, then CI on its pushed head. A red gate, or red CI, goes
  // back to the merger's session as a follow-up, within its cap, and both run again.
  // When both pass, the PR writer writes the body and the host marks the spec PR
  // ready. Otherwise the PR stays a draft, with the reason in the run log. A failure
  // is logged, never thrown: the tickets stay merged and closed either way. Its
  // phases are the spec's own, whichever run finishes it. Returns whether it logged
  // a finish: false only when a ticket is still open, so nothing was finished.
  const finishSpec = async (
    merger: MergerSandbox,
    spec: Spec,
    mergerIterations: number,
  ): Promise<boolean> => {
    const own: IssueBranches = { issue: spec.number, branch: spec.branch, specBranch: spec.branch };
    const stay = async (action: 'draft' | 'failed', detail: string): Promise<boolean> => {
      failed++;
      print(
        `  ✗ spec #${spec.number}: ${action === 'draft' ? 'stays a draft' : 'failed'}: ${detail}`,
      );
      await logFinish(spec, action, detail);
      return true;
    };
    try {
      const subs = await tracker.subIssues(spec.number);
      if (!subs.every((ticket) => ticket.state === 'CLOSED')) return false;
      const specTask: SpecTask = { number: spec.number, title: spec.title, branch: spec.branch };
      const cap = limits.mergerIterations;
      const checks = await checkLoop({
        own,
        agent: 'merger',
        iterations: mergerIterations,
        cap,
        agentFacts,
        gatePhase: 'spec-gate',
        gateName: 'spec gate',
        printed: `spec #${spec.number} gate`,
        runGate: () => merger.runGate(),
        resumeWithGate: (gate) => merger.followUpSpec(specTask, gate),
        // A push after each follow-up: the fix is on the spec branch before the next run.
        afterResume: () => sandboxes.push(spec.branch),
        ci: {
          branch: spec.branch,
          printed: `spec #${spec.number} ci`,
          where: " on the spec PR's head",
          publish: () => sandboxes.push(spec.branch),
          resumeWithCi: (ci) => merger.followUpSpecCi(specTask, ci),
        },
      });
      const { gate } = checks;
      if (checks.stopped === 'gate') {
        return await stay('draft', `its spec gate failed (exit ${gate.exitCode})`);
      }
      // A spec always has CI after its gate, so `checked` is set once the gate passes.
      if (checks.checked === undefined) throw new Error('the spec gate passed without CI');
      const { ci, head } = checks.checked;
      if (checks.stopped === 'ci') {
        return await stay('draft', `CI / Gate is ${ci.state} (${ci.conclusion})`);
      }
      const tickets = await specTicketsOf(spec.branch, subs);
      const written = await phase(
        {
          ...own,
          phase: 'pr-writer',
          decision: {
            action: 'hand-over',
            reason: 'the spec gate and CI passed: the PR writer writes the body',
          },
        },
        () => merger.writeSpecPrBody(specTask, gate, ci, tickets),
        (written) => agentFacts(written.call),
      );
      // Before the PR is marked ready: the head CI checked is still the branch's, and
      // the body names every ticket and its merge commit.
      const drift = await headDrift(spec.branch, head);
      if (drift !== undefined) return await stay('draft', drift);
      // Merging the spec PR would leave the spec open without its closing line.
      if (!closesIssue(written.body, spec.number)) {
        return await stay('draft', `the spec PR body has no "Closes #${spec.number}" line`);
      }
      const other = closesOtherIssue(written.body, spec.number);
      if (other !== undefined) {
        return await stay(
          'draft',
          `the spec PR body closes ${other}, which is not #${spec.number}`,
        );
      }
      // The sub-issues are read again: a ticket reopened or added during the gate or CI
      // is not in the snapshot the body was written from. Each one must be closed, and
      // named in the body.
      const current = await tracker.subIssues(spec.number);
      const open = current.filter((ticket) => ticket.state === 'OPEN');
      if (open.length > 0) {
        const list = open.map((ticket) => `#${ticket.number}`).join(', ');
        return await stay('draft', `${plural(open.length, 'ticket')} still open: ${list}`);
      }
      const missing = missingFromSpecBody(written.body, await specTicketsOf(spec.branch, current));
      if (missing !== undefined) return await stay('draft', missing);
      const url = await tracker.openPrFor(spec.branch);
      if (url === undefined) throw new Error(`no open PR for ${spec.branch}`);
      // The body keeps the shared PR policy's override block, as a new PR's does.
      const { body } = prTitleAndBody(spec.title, spec.branch, written.body);
      await tracker.markReady(url, body);
      print(`  ✓ spec #${spec.number}: ready ${url}`);
      await logFinish(spec, 'ready', url);
      return true;
    } catch (error) {
      return stay('failed', reasonOf(error));
    }
  };

  // Whether a spec is finished by this run, or why not. Its tickets must all be
  // closed, and its branch on origin: a merged ticket put it there. Its PR must be
  // missing or a draft. A spec with open tickets is not a skip: it is not finished
  // yet. A manual run names its specs, so it logs every reason; a frontier run logs
  // only the specs whose tickets are all closed, which the run would finish.
  const finishableSpec = async (spec: TrackedIssue): Promise<Spec | undefined> => {
    const manual = mode.kind === 'manual';
    const blocked = async (reason: string): Promise<undefined> => {
      if (manual) await skip(spec.number, reason);
      return undefined;
    };
    const skipped = async (reason: string): Promise<undefined> => {
      await skip(spec.number, reason);
      return undefined;
    };
    if (variant) return skipped('a variant run opens PRs, and a spec has no variant PR');
    if (mergedSpecs.has(spec.number)) return undefined;
    if (spec.state === 'CLOSED') return skipped('already closed');
    const subs = await tracker.subIssues(spec.number);
    if (subs.length === 0) return blocked('it has no tickets');
    const openTickets = subs.filter((ticket) => ticket.state === 'OPEN').length;
    if (openTickets > 0) return blocked(`${plural(openTickets, 'ticket')} still open`);
    if (!isTrusted(spec.author)) return skipped(UNTRUSTED_AUTHOR);
    // A spec handed to a human is left to them: a manual run naming it still finishes it.
    if (mode.kind === 'frontier' && spec.labels.includes('ready-for-human')) {
      return skipped('handed to a human (ready-for-human)');
    }
    const branch = existingBranch(spec.number, '');
    if (branch === undefined) {
      return skipped('no spec branch on origin: none of its tickets was merged');
    }
    // Another open PR that closes the spec would be a second spec PR: it is left alone.
    const competing = spec.closingPrs.find(
      (candidate) => candidate.state === 'OPEN' && candidate.head !== branch,
    );
    if (competing !== undefined) return skipped(`open PR #${competing.number} closes it`);
    const pr = spec.closingPrs.find(
      (candidate) => candidate.state === 'OPEN' && candidate.head === branch,
    );
    if (pr !== undefined && !pr.draft) {
      return skipped(`its spec PR #${pr.number} is ready for review`);
    }
    return { number: spec.number, title: spec.title, branch };
  };

  // Finishes one spec: a merger opens on its branch, the spec PR is written or
  // updated, then the spec is finished as after a last merge. Its merger closes
  // whatever happens.
  const finishOne = async (spec: Spec): Promise<void> => {
    let merger: MergerSandbox;
    try {
      await sandboxes.prepareBase([spec.branch]);
      await sandboxes.ensureSpecBranch(spec.branch);
      merger = await sandboxes.openSpec(spec.branch);
    } catch (error) {
      failed++;
      print(`  ✗ spec #${spec.number}: failed: ${reasonOf(error)}`);
      await logFinish(spec, 'failed', reasonOf(error));
      return;
    }
    try {
      if (!(await publishSpec(spec))) {
        failed++;
        await logFinish(spec, 'failed', 'its spec PR could not be written');
        return;
      }
      await finishSpec(merger, spec, 0);
    } finally {
      await merger.close();
    }
  };

  // The specs this run finishes, after its cycles: a frontier run reads the open
  // specs, a manual run the ones it names. A spec a merge in this run finished is
  // left alone, and no spec is finished once an agent error has stopped the run.
  // Returns the specs it worked on, in order.
  const finishSpecs = async (): Promise<Spec[]> => {
    let candidates: readonly TrackedIssue[];
    if (mode.kind === 'manual') candidates = namedSpecs;
    else if (variant) candidates = [];
    else candidates = await tracker.openSpecs();
    const finishable: Spec[] = [];
    for (const candidate of [...candidates].sort((a, b) => a.number - b.number)) {
      try {
        const spec = await finishableSpec(candidate);
        if (spec !== undefined) finishable.push(spec);
      } catch (error) {
        failed++;
        await skip(candidate.number, `could not be checked: ${reasonOf(error)}`);
      }
    }
    const worked: Spec[] = [];
    for (const spec of finishable) {
      if (phaseErrors > 0) {
        await skip(spec.number, 'an agent error elsewhere in the run stopped it');
        continue;
      }
      print(`  finish spec #${spec.number}: ${spec.title} → ${spec.branch}`);
      await finishOne(spec);
      worked.push(spec);
    }
    return worked;
  };

  // A standalone issue. Its branch was pushed with the gate's head, which CI
  // checked. Ready only when the PR writer has a body: the PR is marked ready
  // with it. Otherwise it stays a draft, with the reason. A PR that is gone is
  // opened: as a draft when it is not ready.
  const publish = async (
    issue: TrackedIssue,
    branch: string,
    worked: Worked,
  ): Promise<Published> => {
    const ready = worked.body !== undefined;
    const { title, body } = prTitleAndBody(
      issue.title,
      branch,
      worked.body ?? `Closes #${issue.number}`,
    );
    const draft = (url: string): Published => ({
      outcome: 'draft',
      detail: `${url} stays a draft: ${worked.draftReason ?? 'it is not ready'}`,
    });
    const existing = await tracker.openPrFor(branch);
    if (existing === undefined) {
      const opened = await tracker.openPr({
        head: branch,
        base: BASE_BRANCH,
        title,
        body,
        draft: !ready,
      });
      return ready ? { outcome: 'opened-pr', detail: opened } : draft(opened);
    }
    if (!ready) return draft(existing);
    await tracker.markReady(existing, body);
    return { outcome: worked.prOpened ? 'opened-pr' : 'updated-pr', detail: existing };
  };

  // What an earlier run left on a continuing branch: its PR's checklist (a ticket's
  // is its spec PR's) and its commits. Read once the branch is fetched.
  const previousWorkOf = async ({ branch, spec }: Selected): Promise<PreviousWork> => {
    const url = await tracker.openPrFor(spec?.branch ?? branch);
    return {
      checklist: url === undefined ? '' : await tracker.prBody(url),
      commits: await sandboxes.commitsOn(branch, spec?.branch ?? BASE_BRANCH),
    };
  };

  // One cycle: every branch it works on is prepared, its issues are worked, then
  // they are published in issue order. A spec branch is created from origin/develop,
  // once, before any ticket forks; a later cycle fetches the spec branch the
  // earlier cycle's merges pushed, so its tickets fork from the merged state.
  const runCycle = async (picked: readonly Selected[]): Promise<void> => {
    const branches = unique(
      picked.flatMap(({ branch, spec }) => (spec === undefined ? [branch] : [branch, spec.branch])),
    );
    const specBranches = unique(
      picked.flatMap(({ spec }) => (spec === undefined ? [] : [spec.branch])),
    );
    await sandboxes.prepareBase(branches);
    for (const specBranch of specBranches) await sandboxes.ensureSpecBranch(specBranch);
    const cycleSelected: Selected[] = [];
    for (const selection of picked) {
      cycleSelected.push(
        selection.continuing
          ? { ...selection, previous: await previousWorkOf(selection) }
          : selection,
      );
    }

    // A ticket whose branch is on its spec branch already is reconciled below, not worked.
    const reconciled = new Set<number>();
    for (const { issue, branch, spec, continuing } of picked) {
      if (spec !== undefined && continuing && (await sandboxes.isMerged(branch, spec.branch))) {
        reconciled.add(issue.number);
      }
    }
    const settled = await settleEach(cycleSelected, limits.parallelSandboxes, (selection) =>
      reconciled.has(selection.issue.number) ? Promise.resolve(undefined) : work(selection),
    );

    // Publishing is sequential, in issue order, so every run writes the same way,
    // and each spec's tickets merge one at a time.
    for (const [i, selection] of cycleSelected.entries()) {
      const { issue, branch, spec } = selection;
      const settledIssue = settled[i];
      // A PR whose gate still fails is published, so the work is visible, but the
      // run fails.
      const record = async (outcome: Outcome, detail: string, gatePassed?: boolean) => {
        // A draft is a PR the run did not deliver ready, so the run fails too.
        const ok =
          outcome !== 'failed' &&
          outcome !== 'draft' &&
          outcome !== 'interrupted' &&
          gatePassed !== false;
        if (!ok) failed++;
        print(
          `  ${ok ? '✓' : '✗'} #${issue.number} (${branch}): ${outcome} ${detail}${gatePassed === false ? ' (gate failed)' : ''}`,
        );
        outcomeOf.set(issue.number, { outcome, detail });
        await runLog.append({
          kind: 'outcome',
          issue: issue.number,
          branch,
          outcome,
          detail,
          ...(gatePassed === undefined ? {} : { gatePassed }),
        });
      };
      // A merge's outcome, recorded the same way for a ticket merged now and one reconciled.
      const recordMerge = async (merge: MergeOutcome, into: Spec, gatePassed?: boolean) => {
        if (merge.merged) {
          await record('merged', `${into.branch} at ${merge.commit}`, gatePassed);
          if (!merge.specPr) failed++;
          if (merge.specFinished !== undefined) finishedByMerge.push(merge.specFinished);
        } else {
          await record(
            interrupted(issue.number) ? 'interrupted' : 'failed',
            merge.reason,
            gatePassed,
          );
        }
      };
      if (spec !== undefined && reconciled.has(issue.number)) {
        await recordMerge(await reconcileTicket(selection, spec), spec);
        continue;
      }
      if (settledIssue?.status !== 'fulfilled') {
        await record(
          interrupted(issue.number) ? 'interrupted' : 'failed',
          String(settledIssue?.reason),
        );
        continue;
      }
      if (settledIssue.value === undefined) {
        await record('no-commits', `nothing ahead of ${spec?.branch ?? BASE_BRANCH}`);
        continue;
      }
      const worked = settledIssue.value;
      const { gate } = worked;
      if (spec !== undefined) {
        await recordMerge(await mergeTicket(selection, spec, gate), spec, gate.passed);
        continue;
      }
      try {
        const published = await publish(issue, branch, worked);
        await record(published.outcome, published.detail, worked.gate.passed);
      } catch (error) {
        await record('failed', `publish failed: ${String(error)}`);
      }
    }
  };

  // Cycles: each one reads the frontier and works what is ready. Cycling stops at
  // the cap, on an agent error, when no issue is ready, or after manual mode's one
  // cycle. Each cycle's start and the reason cycling stopped go to the run log.
  const allSelected: Selected[] = [];
  let cycles = 0;
  let stopReason = '';
  for (;;) {
    await selectCycle();
    if (selected.length === 0) {
      if (cycles === 0) print('No issues to work on. Exiting.');
      stopReason = cycles === 0 ? 'no issue is ready' : 'no issue is ready for another cycle';
      break;
    }
    cycles++;
    const issues = selected.map(({ issue }) => issue.number);
    print(`cycle ${cycles} of ${limits.cycles}: ${issues.map((n) => `#${n}`).join(', ')}`);
    await runLog.append({ kind: 'cycle', cycle: cycles, cap: limits.cycles, issues });
    await runCycle(selected);
    for (const { issue } of selected) handled.add(issue.number);
    allSelected.push(...selected);
    if (mode.kind === 'manual') {
      stopReason = 'manual mode works the named issues once';
      break;
    }
    if (phaseErrors > 0) {
      stopReason = 'an agent error: no new cycle starts';
      break;
    }
    if (cycles >= limits.cycles) {
      stopReason = `the cap of ${plural(limits.cycles, 'cycle')} is reached`;
      break;
    }
  }
  // A run that selected nothing ran no cycle, so there is no cycling to stop.
  if (cycles > 0) {
    await runLog.append({ kind: 'cycle-stop', cycles, cap: limits.cycles, reason: stopReason });
    print(`Stopped cycling after ${plural(cycles, 'cycle')}: ${stopReason}.`);
  }
  // Specs whose tickets are all closed, from any earlier run too, are finished last.
  const finishedSpecs = await finishSpecs();

  // One summary per PR the run touched: a standalone issue's PR, or the spec PR its
  // tickets belong to, and the spec PR of each spec finished here, which carries the
  // spec's own finish. An issue with no PR yet (a standalone issue before its first
  // push, a ticket before its spec's PR) gets its own summary on the issue. Each PR
  // is read once, so a PR that is not open gets none.
  const touched = new Map<string, number[]>();
  const touch = (prBranch: string, number: number): void => {
    touched.set(prBranch, [...(touched.get(prBranch) ?? []), number]);
  };
  for (const { issue, branch, spec } of allSelected) touch(spec?.branch ?? branch, issue.number);
  for (const spec of [...finishedByMerge, ...finishedSpecs]) touch(spec.branch, spec.number);
  // Every summary of this run carries its id, so a run that is on both a PR and an
  // issue is counted once.
  const runId = randomUUID();

  // Posts one summary on a PR or an issue. True when it was posted.
  const postSummary = async (
    numbers: readonly number[],
    where: { readonly pr: string } | { readonly issue: number },
    post: (body: string) => Promise<void>,
  ): Promise<boolean> => {
    const issues: SummarizedIssue[] = numbers.map((number) => ({
      number,
      outcome: outcomeOf.get(number)?.outcome ?? 'not-run',
      detail: outcomeOf.get(number)?.detail ?? '',
      phases: phasesOf.get(number) ?? [],
    }));
    const label = 'pr' in where ? where.pr : `#${where.issue}`;
    const recordOf = (action: 'posted' | 'failed', detail: string): RunRecord =>
      'pr' in where
        ? { kind: 'pr-summary', pr: where.pr, action, detail }
        : { kind: 'issue-summary', issue: where.issue, action, detail };
    try {
      await post(runSummary(issues, { id: runId, log: runLog.path }));
      print(`  summary posted on ${label}`);
      await runLog.append(recordOf('posted', label));
      return true;
    } catch (error) {
      failed++;
      print(`  ✗ ${label}: could not post the run summary: ${reasonOf(error)}`);
      await runLog.append(recordOf('failed', reasonOf(error)));
      return false;
    }
  };

  // After an issue's summary is posted, its failed runs are counted from the summaries
  // on its PR (when it has one) and on the issue, this one included. One that reaches
  // the configured number of failed runs is handed to a human. Frontier runs only: a
  // manual run works the issues the maintainer named, and they keep their labels.
  const handOverFailed = async (
    pr: string | undefined,
    numbers: readonly number[],
  ): Promise<void> => {
    if (mode.kind !== 'frontier') return;
    const onPr = pr === undefined ? [] : await tracker.prComments(pr);
    for (const number of numbers) {
      const current = outcomeOf.get(number);
      if (current === undefined || !FAILED_ATTEMPT_OUTCOMES.includes(current.outcome)) continue;
      const recorded = recordedOutcomes([...onPr, ...(await tracker.issueComments(number))]);
      const attempts = recorded.filter(
        (entry) => entry.number === number && FAILED_ATTEMPT_OUTCOMES.includes(entry.outcome),
      ).length;
      if (attempts < limits.failedAttempts) continue;
      try {
        await tracker.handOver(number, handOverComment(attempts, current.detail, runLog.path));
        print(`  ✗ #${number}: handed to a human after ${attempts} failed runs`);
        await runLog.append({
          kind: 'hand-over',
          issue: number,
          attempts,
          action: 'handed-over',
          detail: current.detail,
        });
      } catch (error) {
        failed++;
        print(`  ✗ #${number}: could not hand over: ${reasonOf(error)}`);
        await runLog.append({
          kind: 'hand-over',
          issue: number,
          attempts,
          action: 'failed',
          detail: reasonOf(error),
        });
      }
    }
  };

  for (const [prBranch, numbers] of touched) {
    let url: string | undefined;
    try {
      url = await tracker.openPrFor(prBranch);
    } catch (error) {
      failed++;
      print(`  ✗ ${prBranch}: could not read its PR: ${reasonOf(error)}`);
      await runLog.append({
        kind: 'pr-summary',
        pr: prBranch,
        action: 'failed',
        detail: reasonOf(error),
      });
      continue;
    }
    if (url !== undefined) {
      const pr = url;
      if (await postSummary(numbers, { pr }, (body) => tracker.commentPr(pr, body))) {
        await handOverFailed(pr, numbers);
      }
      continue;
    }
    for (const number of numbers) {
      const posted = await postSummary([number], { issue: number }, (body) =>
        tracker.commentIssue(number, body),
      );
      if (posted) await handOverFailed(undefined, [number]);
    }
  }

  return { exitCode: failed > 0 ? 1 : 0 };
};
