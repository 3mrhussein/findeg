// The summary comment a run posts on each PR it touched: the outcome of each
// issue, then one table row per phase that ran, with its model, outcome,
// duration, tokens and decision. Pure: the orchestrator posts the text.

import type { PhaseRecord, TokenUsage } from './orchestrator.ts';

/** One issue's part of a run. A spec's PR has one per ticket. */
export interface SummarizedIssue {
  readonly number: number;
  /** The issue's outcome in this run, e.g. `merged`, `draft` or `failed`. */
  readonly outcome: string;
  readonly detail: string;
  readonly phases: readonly PhaseRecord[];
}

const NONE = '—';
const ZERO: TokenUsage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };

const duration = (ms: number): string => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};

const count = (n: number): string => n.toLocaleString('en-US');

// A phase's tokens summed over its iterations; an iteration that reports none adds nothing.
const sumTokens = (tokens: readonly (TokenUsage | null)[]): TokenUsage =>
  tokens.reduce<TokenUsage>(
    (total, use) =>
      use === null
        ? total
        : {
            input: total.input + use.input,
            cacheRead: total.cacheRead + use.cacheRead,
            cacheWrite: total.cacheWrite + use.cacheWrite,
            output: total.output + use.output,
          },
    ZERO,
  );

const tokenText = (use: TokenUsage): string =>
  `${count(use.input)} / ${count(use.cacheRead)} / ${count(use.cacheWrite)} / ${count(use.output)}`;

// A table cell: no pipe or line break can end it early.
const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

const phaseName = (phase: PhaseRecord): string => {
  const iterations = phase.iterations > 1 ? ` ×${phase.iterations}` : '';
  const pass = phase.pass === undefined ? '' : ` ${phase.pass}`;
  return `${phase.phase}${pass}${iterations}`;
};

const modelText = (phase: PhaseRecord): string =>
  phase.model === null ? NONE : `${phase.model} (${phase.effort ?? 'default'})`;

const decisionText = (phase: PhaseRecord): string =>
  phase.decision === null ? NONE : `${phase.decision.action}: ${phase.decision.reason}`;

const rowOf = (issue: SummarizedIssue, phase: PhaseRecord): string => {
  const outcome = phase.detail === '' ? phase.outcome : `${phase.outcome} (${phase.detail})`;
  const tokens = phase.tokens.length === 0 ? NONE : tokenText(sumTokens(phase.tokens));
  return `| #${issue.number} | ${cell(phaseName(phase))} | ${cell(modelText(phase))} | ${cell(outcome)} | ${duration(phase.durationMs)} | ${tokens} | ${cell(decisionText(phase))} |`;
};

// Each summary ends with a machine-readable line: the run's log and each issue's
// outcome. A later run reads it to count the failed runs of an issue (see
// recordedOutcomes). `--` is escaped, so the line can never end the HTML comment.
const MARKER_PREFIX = '<!-- sandcastle-run ';
const MARKER_SUFFIX = ' -->';
const MARKER_LINE = new RegExp(`^${MARKER_PREFIX}(.*)${MARKER_SUFFIX}$`, 'm');

/** The run a summary belongs to: its id, and the run log it wrote, when it is a file. */
export interface SummarizedRun {
  /** Names the run, so one run's summary on a PR and on an issue counts once. */
  readonly id?: string | undefined;
  readonly log?: string | undefined;
}

const markerOf = (issues: readonly SummarizedIssue[], run: SummarizedRun): string => {
  const record = {
    run: run.id ?? null,
    log: run.log ?? null,
    outcomes: issues.map((issue) => ({
      number: issue.number,
      outcome: issue.outcome,
      detail: issue.detail,
    })),
  };
  return `${MARKER_PREFIX}${JSON.stringify(record).replaceAll('--', '\\u002d\\u002d')}${MARKER_SUFFIX}`;
};

/** One issue's outcome in an earlier run, as its summary on a PR or an issue recorded it. */
export interface RecordedOutcome {
  readonly number: number;
  readonly outcome: string;
  readonly detail: string;
  /** The run log the run wrote, when it wrote one to a file. */
  readonly log: string | undefined;
  /** The run's id, when its summary had one. */
  readonly run: string | undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * Every outcome the run summaries among `comments` recorded, oldest first. A
 * comment that is not a summary, or whose marker is unreadable, records nothing.
 * A run is recorded once per issue, however many comments carry it: a run's
 * summary on a PR and on an issue is one run. A summary without a run id is its own run.
 */
export const recordedOutcomes = (comments: readonly string[]): RecordedOutcome[] => {
  const seen = new Set<string>();
  const outcomes = comments.flatMap((body) => {
    const json = MARKER_LINE.exec(body)?.[1];
    if (json === undefined) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return [];
    }
    if (!isRecord(parsed) || !Array.isArray(parsed.outcomes)) return [];
    const log = typeof parsed.log === 'string' ? parsed.log : undefined;
    const run = typeof parsed.run === 'string' ? parsed.run : undefined;
    return parsed.outcomes.flatMap((entry: unknown): RecordedOutcome[] => {
      if (!isRecord(entry)) return [];
      const { number, outcome, detail } = entry;
      if (typeof number !== 'number' || typeof outcome !== 'string') return [];
      return [{ number, outcome, detail: typeof detail === 'string' ? detail : '', log, run }];
    });
  });
  return outcomes.filter((entry) => {
    if (entry.run === undefined) return true;
    const key = `${entry.run}\n${entry.number}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/** The run's summary comment, with the run it belongs to. */
export const runSummary = (issues: readonly SummarizedIssue[], run: SummarizedRun = {}): string => {
  const outcomes = issues.map(
    (issue) =>
      `- #${issue.number}: ${issue.outcome}${issue.detail === '' ? '' : ` (${issue.detail})`}`,
  );
  const phases = issues.flatMap((issue) => issue.phases.map((phase) => ({ issue, phase })));
  const lines = ['Sandcastle run summary', '', ...outcomes];
  const marker = markerOf(issues, run);
  if (phases.length === 0) return [...lines, '', 'No phase ran.', '', marker].join('\n');

  const totalMs = phases.reduce((total, { phase }) => total + phase.durationMs, 0);
  const totalTokens = sumTokens(phases.flatMap(({ phase }) => phase.tokens));
  return [
    ...lines,
    '',
    '| Issue | Phase | Model (effort) | Outcome | Duration | Tokens in / cache read / cache write / out | Decision |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...phases.map(({ issue, phase }) => rowOf(issue, phase)),
    '',
    `Total: ${duration(totalMs)}, tokens ${tokenText(totalTokens)}.`,
    '',
    marker,
  ].join('\n');
};
