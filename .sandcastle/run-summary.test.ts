// The run summary comment's text, from phase records. Run with
// `node --test '.sandcastle/*.test.ts'`.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PhaseRecord } from './orchestrator.ts';
import { runSummary } from './run-summary.ts';

const phase = (overrides: Partial<PhaseRecord>): PhaseRecord => ({
  kind: 'phase',
  issue: 5,
  phase: 'implementer',
  branch: 'feat/5-sandcastle',
  model: 'claude-haiku-5-5',
  effort: 'default',
  startedAt: '2026-12-07T10:00:00.000Z',
  endedAt: '2026-12-07T10:02:05.000Z',
  durationMs: 125_000,
  iterations: 1,
  tokens: [{ input: 1_000, cacheRead: 20_000, cacheWrite: 300, output: 500 }],
  completionSignal: '<promise>COMPLETE</promise>',
  decision: null,
  outcome: 'done',
  detail: '',
  ...overrides,
});

describe('the run summary', () => {
  it('lists each issue outcome, then one row per phase with its model, outcome, duration, tokens and decision', () => {
    const text = runSummary([
      {
        number: 5,
        outcome: 'draft',
        detail: 'https://github.test/pull/9 stays a draft: its gate failed (exit 1)',
        phases: [
          phase({}),
          phase({
            phase: 'gate',
            model: null,
            effort: null,
            iterations: 0,
            tokens: [],
            completionSignal: null,
            outcome: 'failed',
            detail: 'exit 1',
            pass: 1,
          }),
          phase({
            phase: 'implementer',
            decision: { action: 'resume', reason: 'the gate failed (exit 1)' },
            iterations: 2,
            tokens: [{ input: 1, cacheRead: 2, cacheWrite: 3, output: 4 }, null],
            durationMs: 3_000,
          }),
        ],
      },
    ]);

    assert.equal(
      text,
      [
        'Sandcastle run summary',
        '',
        '- #5: draft (https://github.test/pull/9 stays a draft: its gate failed (exit 1))',
        '',
        '| Issue | Phase | Model (effort) | Outcome | Duration | Tokens in / cache read / cache write / out | Decision |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        '| #5 | implementer | claude-haiku-5-5 (default) | done | 2m 5s | 1,000 / 20,000 / 300 / 500 | — |',
        '| #5 | gate 1 | — | failed (exit 1) | 2m 5s | — | — |',
        '| #5 | implementer ×2 | claude-haiku-5-5 (default) | done | 0m 3s | 1 / 2 / 3 / 4 | resume: the gate failed (exit 1) |',
        '',
        'Total: 4m 13s, tokens 1,001 / 20,002 / 303 / 504.',
      ].join('\n'),
    );
  });

  it('keeps a pipe in a cell from ending it early', () => {
    const text = runSummary([
      {
        number: 6,
        outcome: 'failed',
        detail: 'a | b',
        phases: [phase({ issue: 6, outcome: 'error', detail: 'x | y' })],
      },
    ]);

    assert.match(
      text,
      /\| #6 \| implementer \| claude-haiku-5-5 \(default\) \| error \(x \\\| y\) \|/,
    );
  });

  it('says so when no phase ran', () => {
    const text = runSummary([
      { number: 7, outcome: 'no-commits', detail: 'nothing ahead', phases: [] },
    ]);

    assert.equal(
      text,
      'Sandcastle run summary\n\n- #7: no-commits (nothing ahead)\n\nNo phase ran.',
    );
  });
});
