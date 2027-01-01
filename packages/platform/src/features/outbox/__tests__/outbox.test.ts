import { describe, expect, it, vi } from 'vitest';
import {
  backoffSeconds,
  claimNext,
  claimPending,
  countByStatus,
  enqueue,
  getById,
  listExhausted,
  markAttemptFailed,
  markDelivered,
  markExpired,
  markFailed,
  markProcessed,
  purgeDelivered,
  requeueExhausted,
} from '../index';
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

  it('claims one due row with a generated leaseToken using SQL now()', async () => {
    const claimedRow = {
      id: 'evt-next',
      kind: 'orders.accepted',
      payload: { orderId: 9 },
      status: 'processing',
      attempts: 1,
      nextAttemptAt: new Date('2027-01-01T00:00:00.000Z'),
      leaseToken: 'tok',
      leaseUntil: new Date('2027-01-01T00:01:00.000Z'),
      lastError: null,
      deliveredAt: null,
      createdAt: new Date('2027-01-01T00:00:00.000Z'),
    };
    const forUpdate = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'evt-next' }])
      .mockResolvedValueOnce([]);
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

    const claimed = await claimNext(tx);
    expect(claimed?.row).toEqual(claimedRow);
    expect(typeof claimed?.leaseToken).toBe('string');
    expect(claimed?.leaseToken.length).toBeGreaterThan(0);
    expect(forUpdate).toHaveBeenCalledWith('update', { skipLocked: true });

    expect(await claimNext(tx)).toBeNull();
  });

  it('marks rows delivered, expired, or failed by lease and supports requeue/purge/reads', async () => {
    const returning = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'evt-1' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'evt-1' }])
      .mockResolvedValueOnce([{ id: 'evt-1' }])
      .mockResolvedValueOnce([{ id: 'evt-1' }])
      .mockResolvedValueOnce([{ id: 'evt-1' }]);
    const whereUpdate = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where: whereUpdate });
    const update = vi.fn().mockReturnValue({ set });

    const whereDelete = vi.fn().mockReturnValue({ returning });
    const del = vi.fn().mockReturnValue({ where: whereDelete });

    const groupBy = vi.fn().mockResolvedValue([
      { status: 'pending', count: 2 },
      { status: 'exhausted', count: 1 },
    ]);
    const fromCount = vi.fn().mockReturnValue({ groupBy });

    const row = { id: 'evt-1', status: 'exhausted' };
    const whereGet = vi.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
    const fromGet = vi.fn().mockReturnValue({ where: whereGet });

    const limitList = vi.fn().mockResolvedValue([row]);
    const orderByList = vi.fn().mockReturnValue({ limit: limitList });
    const whereList = vi.fn().mockReturnValue({ orderBy: orderByList });
    const fromList = vi.fn().mockReturnValue({ where: whereList });

    const select = vi
      .fn()
      .mockReturnValueOnce({ from: fromCount })
      .mockReturnValueOnce({ from: fromGet })
      .mockReturnValueOnce({ from: fromGet })
      .mockReturnValueOnce({ from: fromList });

    const executor = { select, update, delete: del } as unknown as PlatformExecutor;

    expect(await markDelivered('evt-1', 'lease-1', executor)).toBe(true);
    expect(await markExpired('evt-1', 'stale', executor)).toBe(false);
    expect(await markAttemptFailed('evt-1', 'lease-1', 1, 'oops', executor)).toBe(true);
    expect(await markAttemptFailed('evt-1', 'lease-1', 8, 'fatal', executor)).toBe(true);
    expect(await requeueExhausted('evt-1', executor)).toBe(true);
    expect(await purgeDelivered(executor)).toBe(1);
    expect(await countByStatus(executor)).toEqual({
      pending: 2,
      processing: 0,
      delivered: 0,
      exhausted: 1,
      expired: 0,
    });
    expect(await getById('evt-1', executor)).toEqual(row);
    expect(await getById('missing', executor)).toBeNull();
    expect(await listExhausted(20, executor)).toEqual([row]);
    expect([1, 2, 8].map(backoffSeconds)).toEqual([30, 60, 3600]);
  });
});
