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

export const runSummary = (issues: readonly SummarizedIssue[]): string => {
  const outcomes = issues.map(
    (issue) =>
      `- #${issue.number}: ${issue.outcome}${issue.detail === '' ? '' : ` (${issue.detail})`}`,
  );
  const phases = issues.flatMap((issue) => issue.phases.map((phase) => ({ issue, phase })));
  const lines = ['Sandcastle run summary', '', ...outcomes];
  if (phases.length === 0) return [...lines, '', 'No phase ran.'].join('\n');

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
  ].join('\n');
};
