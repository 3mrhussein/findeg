import { describe, expect, it, vi } from 'vitest';
import {
  isInventoryTransaction,
  resolveInventoryDatabase,
  resolveInventoryExecutor,
  withInventoryTransaction,
  type InventoryQueryDatabase,
  type InventoryQueryTransaction,
} from '../index';

const mockDb = {
  select: vi.fn(),
  selectDistinct: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  transaction: vi.fn(),
};

vi.mock('@findeg/db/connection', () => ({ db: mockDb }));

function makeTx(): InventoryQueryTransaction {
  return {
    select: vi.fn(),
    selectDistinct: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    rollback: vi.fn(),
  } as unknown as InventoryQueryTransaction;
}

describe('inventory database helpers', () => {
  it('distinguishes transactions from database handles', () => {
    const tx = makeTx();
    expect(isInventoryTransaction(tx)).toBe(true);
    expect(isInventoryTransaction(mockDb as unknown as InventoryQueryDatabase)).toBe(false);
  });

  it('resolves explicit executor or lazily loads default db', async () => {
    const tx = makeTx();
    expect(await resolveInventoryExecutor(tx)).toBe(tx);
    expect(await resolveInventoryDatabase()).toBe(mockDb);
    expect(await resolveInventoryExecutor()).toBe(mockDb);
  });

  it('reuses tx, delegates database transaction, or loads default db', async () => {
    const tx = makeTx();
    expect(await withInventoryTransaction(tx, (active) => Promise.resolve(active))).toBe(tx);

    const db = {
      ...mockDb,
      transaction: vi.fn((fn: (inner: InventoryQueryTransaction) => Promise<string>) => fn(tx)),
    } as unknown as InventoryQueryDatabase;
    expect(
      await withInventoryTransaction(db, (active) => Promise.resolve(active === tx ? 'ok' : 'no')),
    ).toBe('ok');

    mockDb.transaction.mockImplementationOnce(
      (fn: (inner: InventoryQueryTransaction) => Promise<number>) => fn(tx),
    );
    expect(await withInventoryTransaction(undefined, () => Promise.resolve(7))).toBe(7);
  });
});
