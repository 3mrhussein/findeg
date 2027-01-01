import { describe, expect, it, vi } from 'vitest';
import { claimPending, enqueue, markFailed, markProcessed } from '../index';
import type { PlatformExecutor, PlatformTransaction } from '../../../types';

describe('platform outbox', () => {
  it('enqueues idempotently inside the caller transaction', async () => {
    const returning = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'evt-1' }])
      .mockResolvedValueOnce([]);
    const onConflictDoNothing = vi.fn().mockReturnValue({ returning });
    const values = vi.fn().mockReturnValue({ onConflictDoNothing });
    const insert = vi.fn().mockReturnValue({ values });
    const tx = { insert } as unknown as PlatformTransaction;

    const first = await enqueue(tx, {
      id: 'evt-1',
      kind: 'orders.accepted',
      payload: { orderId: 1 },
      nextAttemptAt: new Date('2027-01-01T00:00:00.000Z'),
    });
    const duplicate = await enqueue(tx, {
      id: 'evt-1',
      kind: 'orders.accepted',
      payload: { orderId: 1 },
    });

    expect(first).toEqual({ enqueued: true });
    expect(duplicate).toEqual({ enqueued: false });
  });

  it('claims pending due rows with FOR UPDATE SKIP LOCKED', async () => {
    const now = new Date('2027-01-01T00:00:00.000Z');
    const claimedRow = {
      id: 'evt-1',
      kind: 'orders.accepted',
      payload: { orderId: 1 },
      status: 'processing',
      attempts: 1,
      nextAttemptAt: now,
      leaseToken: 'lease-1',
      leaseUntil: new Date(now.getTime() + 60_000),
      lastError: null,
      deliveredAt: null,
      createdAt: now,
    };

    const forUpdate = vi.fn().mockResolvedValue([{ id: 'evt-1' }]);
    const limit = vi.fn().mockReturnValue({ for: forUpdate });
    const orderBy = vi.fn().mockReturnValue({ limit });
    const whereSelect = vi.fn().mockReturnValue({ orderBy });
    const from = vi.fn().mockReturnValue({ where: whereSelect });
    const select = vi.fn().mockReturnValue({ from });

    const returning = vi.fn().mockResolvedValue([claimedRow]);
    const whereUpdate = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where: whereUpdate });
    const update = vi.fn().mockReturnValue({ set });

    const tx = { select, update, rollback: vi.fn() } as unknown as PlatformTransaction;

    const rows = await claimPending(tx, { now, leaseToken: 'lease-1' });
    expect(rows).toEqual([claimedRow]);
    expect(forUpdate).toHaveBeenCalledWith('update', { skipLocked: true });
  });

  it('marks leased rows delivered or returns false on lease loss', async () => {
    const returning = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'evt-1' }])
      .mockResolvedValueOnce([]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const update = vi.fn().mockReturnValue({ set });
    const executor = { update } as unknown as PlatformExecutor;

    const now = new Date('2027-01-01T00:00:00.000Z');
    expect(
      await markProcessed(executor, { id: 'evt-1', leaseToken: 'lease-1', processedAt: now }),
    ).toBe(true);
    expect(
      await markProcessed(executor, { id: 'evt-1', leaseToken: 'stale', processedAt: now }),
    ).toBe(false);
  });

  it('retries failed rows with backoff and exhausts at maxAttempts', async () => {
    const returning = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'evt-1' }])
      .mockResolvedValueOnce([{ id: 'evt-1' }]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const update = vi.fn().mockReturnValue({ set });
    const executor = { update } as unknown as PlatformExecutor;
    const now = new Date('2027-01-01T00:00:00.000Z');

    const retry = await markFailed(executor, {
      id: 'evt-1',
      leaseToken: 'lease-1',
      attempts: 1,
      error: 'temporary outage',
      now,
    });
    expect(retry).toEqual({ updated: true, exhausted: false });

    const exhausted = await markFailed(executor, {
      id: 'evt-1',
      leaseToken: 'lease-1',
      attempts: 8,
      error: 'permanent failure',
      now,
    });
    expect(exhausted).toEqual({ updated: true, exhausted: true });
  });
});
