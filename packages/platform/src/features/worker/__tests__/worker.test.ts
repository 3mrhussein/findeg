import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutboxRow, TimerRow } from '@findeg/db/schema/platform';
import type { PlatformExecutor } from '../../../types';
import { recurringTimerDedupeKey, runWorkerTick, startWorker } from '../index';

const mocks = vi.hoisted(() => ({
  claimPendingOutbox: vi.fn(),
  markOutboxProcessed: vi.fn(),
  markOutboxExpired: vi.fn(),
  markOutboxFailed: vi.fn(),
  claimDueTimers: vi.fn(),
  markTimerCompleted: vi.fn(),
  markTimerFailed: vi.fn(),
}));

vi.mock('../../outbox', () => ({
  claimPending: mocks.claimPendingOutbox,
  markProcessed: mocks.markOutboxProcessed,
  markExpired: mocks.markOutboxExpired,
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

    const outboxOk = vi.fn().mockResolvedValue('delivered');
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
      outbox: { claimed: 3, processed: 1, expired: 0, failed: 1, exhausted: 1 },
      timers: { claimed: 3, completed: 1, failed: 1, retried: 1 },
    });
  });

  it('marks outbox rows expired when a handler returns expired', async () => {
    mocks.claimPendingOutbox.mockResolvedValue([makeOutboxRow('o-exp', 'guest-access')]);
    mocks.markOutboxExpired.mockResolvedValue(true);
    mocks.claimDueTimers.mockResolvedValue([]);

    const summary = await runWorkerTick({
      db,
      now,
      workerId: 'worker-exp',
      leaseTokenFactory: () => 'lease-exp',
      outboxHandlers: {
        'guest-access': () => Promise.resolve('expired'),
      },
      timerHandlers: {},
    });

    expect(mocks.markOutboxExpired).toHaveBeenCalledWith('o-exp', 'lease-exp', db);
    expect(mocks.markOutboxProcessed).not.toHaveBeenCalled();
    expect(summary).toEqual({
      outbox: { claimed: 1, processed: 0, expired: 1, failed: 0, exhausted: 0 },
      timers: { claimed: 0, completed: 0, failed: 0, retried: 0 },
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
      outbox: { claimed: 2, processed: 0, expired: 0, failed: 1, exhausted: 1 },
      timers: { claimed: 2, completed: 0, failed: 1, retried: 1 },
    });
  });
});

describe('recurringTimerDedupeKey', () => {
  it('aligns timestamps in the same interval slot to one deterministic dedupe key', () => {
    const intervalMs = 3_600_000;
    const t1 = new Date('2027-01-01T12:05:00.000Z');
    const t2 = new Date('2027-01-01T12:59:59.000Z');
    const t3 = new Date('2027-01-01T13:00:00.000Z');

    expect(recurringTimerDedupeKey('platform.cleanup', t1, intervalMs)).toBe(
      recurringTimerDedupeKey('platform.cleanup', t2, intervalMs),
    );
    expect(recurringTimerDedupeKey('platform.cleanup', t1, intervalMs)).not.toBe(
      recurringTimerDedupeKey('platform.cleanup', t3, intervalMs),
    );
  });
});

describe('startWorker', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('logs readiness without secrets, survives tick errors, and waits for in-flight work on stop', async () => {
    const logs: string[] = [];
    const errors: unknown[] = [];
    let releaseTick!: () => void;
    const secondTickStarted = new Promise<void>((resolve) => {
      mocks.claimPendingOutbox
        .mockRejectedValueOnce(new Error('transient db blip'))
        .mockImplementationOnce(async () => {
          resolve();
          await new Promise<void>((r) => {
            releaseTick = r;
          });
          return [];
        });
    });
    mocks.claimDueTimers.mockResolvedValue([]);

    const onStart = vi.fn().mockResolvedValue(undefined);
    const worker = await startWorker({
      db,
      workerId: 'worker-loop',
      pollIntervalMs: 10,
      outboxHandlers: {},
      timerHandlers: {},
      onStart,
      onError: (err) => errors.push(err),
      writeLog: (line) => logs.push(line),
    });

    expect(onStart).toHaveBeenCalledWith('worker-loop');
    expect(JSON.parse(logs[0] ?? '{}')).toEqual({
      event: 'worker.ready',
      workerId: 'worker-loop',
      pollIntervalMs: 10,
    });

    await secondTickStarted;
    expect(errors).toHaveLength(1);

    let stopped = false;
    const stopPromise = worker.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);

    releaseTick();
    await stopPromise;
    expect(stopped).toBe(true);
    await worker.stop(); // idempotent

    expect(JSON.parse(logs.at(-1) ?? '{}')).toEqual({
      event: 'worker.stopped',
      workerId: 'worker-loop',
    });
  });

  it('redacts raw error.message in worker.tick_error logs and includes errorName and optional SQL code', async () => {
    const logs: string[] = [];
    const sensitive = Object.assign(new Error('insert failed for email secret@example.com'), {
      code: '23505',
    });
    mocks.claimPendingOutbox.mockRejectedValueOnce(sensitive);

    const worker = await startWorker({
      db,
      workerId: 'worker-default-err',
      pollIntervalMs: 500,
      outboxHandlers: {},
      timerHandlers: {},
      writeLog: (line) => logs.push(line),
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    await worker.stop();

    const tickError = logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.event === 'worker.tick_error');
    expect(tickError).toEqual({
      event: 'worker.tick_error',
      workerId: 'worker-default-err',
      errorName: 'Error',
      errorCode: '23505',
    });
    expect(logs.join('\n')).not.toContain('secret@example.com');

    await expect(
      startWorker({
        db,
        pollIntervalMs: 0,
        outboxHandlers: {},
        timerHandlers: {},
      }),
    ).rejects.toThrow(/pollIntervalMs/);
  });

  it('logs UnknownError for non-Error thrown values in worker.tick_error', async () => {
    const logs: string[] = [];
    mocks.claimPendingOutbox.mockRejectedValueOnce('sensitive-raw-string');

    const worker = await startWorker({
      db,
      workerId: 'worker-unknown-err',
      pollIntervalMs: 500,
      outboxHandlers: {},
      timerHandlers: {},
      writeLog: (line) => logs.push(line),
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    await worker.stop();

    const tickError = logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.event === 'worker.tick_error');
    expect(tickError).toEqual({
      event: 'worker.tick_error',
      workerId: 'worker-unknown-err',
      errorName: 'UnknownError',
    });
    expect(logs.join('\n')).not.toContain('sensitive-raw-string');
  });
});
