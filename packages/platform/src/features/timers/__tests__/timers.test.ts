import { describe, expect, it, vi } from 'vitest';
import { cancel, claimDue, markCompleted, markFailed, schedule } from '../index';
import type { PlatformExecutor, PlatformTransaction } from '../../../types';

describe('platform timers', () => {
  const now = new Date('2027-01-01T00:00:00.000Z');

  it('schedules a timer and returns null on duplicate dedupeKey', async () => {
    const row = {
      id: 1,
      kind: 'orders.expire',
      dedupeKey: 'expire:1',
      payload: { orderId: 1 },
      runAt: now,
      status: 'pending',
      attempts: 0,
      maxAttempts: 5,
      claimedAt: null,
      claimedBy: null,
      lastError: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    const returning = vi.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
    const onConflictDoNothing = vi.fn().mockReturnValue({ returning });
    const values = vi.fn().mockReturnValue({ onConflictDoNothing });
    const insert = vi.fn().mockReturnValue({ values });
    const executor = { insert } as unknown as PlatformExecutor;

    expect(
      await schedule(executor, {
        kind: 'orders.expire',
        dedupeKey: 'expire:1',
        payload: { orderId: 1 },
        runAt: now,
        now,
      }),
    ).toEqual(row);
    expect(
      await schedule(executor, {
        kind: 'orders.expire',
        dedupeKey: 'expire:1',
        runAt: now,
        now,
      }),
    ).toBeNull();
  });

  it('cancels pending timers by id or dedupeKey and asserts an identifier', async () => {
    const returning = vi
      .fn()
      .mockResolvedValueOnce([{ id: 1 }])
      .mockResolvedValueOnce([]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const update = vi.fn().mockReturnValue({ set });
    const executor = { update } as unknown as PlatformExecutor;

    expect(await cancel(executor, { id: 1, now })).toBe(true);
    expect(await cancel(executor, { dedupeKey: 'expire:missing', now })).toBe(false);
    await expect(cancel(executor, { now })).rejects.toThrow(
      'timers.cancel requires either id or dedupeKey',
    );
  });

  it('claims due pending timers with FOR UPDATE SKIP LOCKED', async () => {
    const claimed = { id: 1, kind: 'orders.expire', status: 'claimed', attempts: 1 };
    const forUpdate = vi.fn().mockResolvedValue([{ id: 1 }]);
    const limit = vi.fn().mockReturnValue({ for: forUpdate });
    const orderBy = vi.fn().mockReturnValue({ limit });
    const whereSelect = vi.fn().mockReturnValue({ orderBy });
    const from = vi.fn().mockReturnValue({ where: whereSelect });
    const select = vi.fn().mockReturnValue({ from });

    const returning = vi.fn().mockResolvedValue([claimed]);
    const whereUpdate = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where: whereUpdate });
    const update = vi.fn().mockReturnValue({ set });
    const tx = { select, update, rollback: vi.fn() } as unknown as PlatformTransaction;

    const rows = await claimDue(tx, { now, workerId: 'worker-1' });
    expect(rows).toEqual([claimed]);
    expect(forUpdate).toHaveBeenCalledWith('update', { skipLocked: true });
  });

  it('marks timers completed, retried, or failed', async () => {
    const returning = vi
      .fn()
      .mockResolvedValueOnce([{ id: 1 }])
      .mockResolvedValueOnce([{ id: 1 }])
      .mockResolvedValueOnce([{ id: 1 }]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const update = vi.fn().mockReturnValue({ set });
    const executor = { update } as unknown as PlatformExecutor;

    expect(await markCompleted(executor, { id: 1, workerId: 'worker-1', completedAt: now })).toBe(
      true,
    );
    expect(
      await markFailed(executor, {
        id: 1,
        workerId: 'worker-1',
        attempts: 1,
        maxAttempts: 3,
        error: 'boom',
        now,
      }),
    ).toEqual({ updated: true, failed: false });
    expect(
      await markFailed(executor, {
        id: 1,
        workerId: 'worker-1',
        attempts: 3,
        maxAttempts: 3,
        error: 'final boom',
        now,
      }),
    ).toEqual({ updated: true, failed: true });
  });
});
