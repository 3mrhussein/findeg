import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutboxRow, TimerRow } from '@findeg/db/schema/platform';
import type { PlatformExecutor } from '../../../types';
import { runWorkerTick } from '../index';

const mocks = vi.hoisted(() => ({
  claimPendingOutbox: vi.fn(),
  markOutboxProcessed: vi.fn(),
  markOutboxFailed: vi.fn(),
  claimDueTimers: vi.fn(),
  markTimerCompleted: vi.fn(),
  markTimerFailed: vi.fn(),
}));

vi.mock('../../outbox', () => ({
  claimPending: mocks.claimPendingOutbox,
  markProcessed: mocks.markOutboxProcessed,
  markFailed: mocks.markOutboxFailed,
}));

vi.mock('../../timers', () => ({
  claimDue: mocks.claimDueTimers,
  markCompleted: mocks.markTimerCompleted,
  markFailed: mocks.markTimerFailed,
}));

const now = new Date('2027-01-01T00:00:00.000Z');
const db = {} as unknown as PlatformExecutor;

function makeOutboxRow(id: string, kind: string, attempts = 1): OutboxRow {
  return {
    id,
    kind,
    payload: {},
    status: 'processing',
    attempts,
    nextAttemptAt: now,
    leaseToken: 'lease-1',
    leaseUntil: new Date(now.getTime() + 60_000),
    lastError: null,
    deliveredAt: null,
    createdAt: now,
  };
}

function makeTimerRow(id: number, kind: string, attempts = 1, maxAttempts = 3): TimerRow {
  return {
    id,
    kind,
    dedupeKey: null,
    payload: {},
    runAt: now,
    status: 'claimed',
    attempts,
    maxAttempts,
    claimedAt: now,
    claimedBy: 'worker-1',
    lastError: null,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe('platform worker tick', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('processes claimed outbox rows and due timers, recording failures and missing handlers', async () => {
    mocks.claimPendingOutbox.mockResolvedValue([
      makeOutboxRow('o-ok', 'email.send'),
      makeOutboxRow('o-missing', 'unknown.kind'),
      makeOutboxRow('o-throw', 'email.fail', 8),
    ]);
    mocks.markOutboxProcessed.mockResolvedValue(true);
    mocks.markOutboxFailed
      .mockResolvedValueOnce({ updated: true, exhausted: false })
      .mockResolvedValueOnce({ updated: true, exhausted: true });

    mocks.claimDueTimers.mockResolvedValue([
      makeTimerRow(1, 'timer.ok'),
      makeTimerRow(2, 'timer.missing'),
      makeTimerRow(3, 'timer.fail', 3, 3),
    ]);
    mocks.markTimerCompleted.mockResolvedValue(true);
    mocks.markTimerFailed
      .mockResolvedValueOnce({ updated: true, failed: false })
      .mockResolvedValueOnce({ updated: true, failed: true });

    const outboxOk = vi.fn().mockResolvedValue(undefined);
    const timerOk = vi.fn().mockResolvedValue(undefined);

    const summary = await runWorkerTick({
      db,
      now,
      workerId: 'worker-1',
      leaseTokenFactory: () => 'lease-1',
      outboxHandlers: {
        'email.send': outboxOk,
        'email.fail': () => Promise.reject(new Error('smtp down')),
      },
      timerHandlers: {
        'timer.ok': timerOk,
        'timer.fail': () => Promise.reject(new Error('timer down')),
      },
    });

    expect(outboxOk).toHaveBeenCalledTimes(1);
    expect(timerOk).toHaveBeenCalledTimes(1);
    expect(summary).toEqual({
      outbox: { claimed: 3, processed: 1, failed: 1, exhausted: 1 },
      timers: { claimed: 3, completed: 1, failed: 1, retried: 1 },
    });
  });

  it('handles exhausted missing outbox handlers and failed missing timer handlers', async () => {
    mocks.claimPendingOutbox.mockResolvedValue([
      makeOutboxRow('o-miss-exhausted', 'missing.outbox', 8),
      makeOutboxRow('o-throw-retry', 'fail.outbox', 1),
    ]);
    mocks.markOutboxFailed
      .mockResolvedValueOnce({ updated: true, exhausted: true })
      .mockResolvedValueOnce({ updated: true, exhausted: false });

    mocks.claimDueTimers.mockResolvedValue([
      makeTimerRow(10, 'missing.timer', 3, 3),
      makeTimerRow(11, 'fail.timer', 1, 3),
    ]);
    mocks.markTimerFailed
      .mockResolvedValueOnce({ updated: true, failed: true })
      .mockResolvedValueOnce({ updated: true, failed: false });

    const summary = await runWorkerTick({
      db,
      now,
      workerId: 'worker-2',
      outboxHandlers: {
        'fail.outbox': () => Promise.reject(new Error('retry me')),
      },
      timerHandlers: {
        'fail.timer': () => Promise.reject(new Error('retry timer')),
      },
    });

    expect(summary).toEqual({
      outbox: { claimed: 2, processed: 0, failed: 1, exhausted: 1 },
      timers: { claimed: 2, completed: 0, failed: 1, retried: 1 },
    });
  });
});
