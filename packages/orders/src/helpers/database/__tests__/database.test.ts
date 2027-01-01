import { describe, expect, it, vi } from 'vitest';

const mockDb = {
  select: vi.fn(),
  transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) => fn({ rollback: vi.fn() })),
};
vi.mock('@findeg/db/connection', () => ({ db: mockDb }));

import {
  isOrderTransaction,
  resolveOrderDatabase,
  resolveOrderExecutor,
  withOrderTransaction,
  type OrderExecutor,
  type OrderReadExecutor,
  type OrderTransaction,
} from '../index';

describe('orders database helpers', () => {
  it('detects transactions by rollback() presence', () => {
    const tx = { rollback: vi.fn() } as unknown as OrderExecutor;
    const db = { transaction: vi.fn() } as unknown as OrderExecutor;
    expect(isOrderTransaction(tx)).toBe(true);
    expect(isOrderTransaction(db)).toBe(false);
  });

  it('returns caller executor, lazily resolves default DB, and runs/reuses transactions', async () => {
    const executor = { select: vi.fn() } as unknown as OrderReadExecutor;
    expect(await resolveOrderExecutor(executor)).toBe(executor);
    expect(await resolveOrderDatabase()).toBe(mockDb);
    expect(await resolveOrderExecutor()).toBe(mockDb);

    const tx = { rollback: vi.fn() } as unknown as OrderTransaction;
    const reused = await withOrderTransaction(tx, (activeTx) => Promise.resolve(activeTx));
    expect(reused).toBe(tx);

    const opened = await withOrderTransaction(undefined, (activeTx) => Promise.resolve(activeTx));
    expect(opened).toHaveProperty('rollback');
    expect(mockDb.transaction).toHaveBeenCalledOnce();
  });
});
