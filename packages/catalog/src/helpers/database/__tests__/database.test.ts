import { describe, expect, it, vi } from 'vitest';
import {
  isCatalogTransaction,
  resolveCatalogDatabase,
  resolveCatalogExecutor,
  withCatalogTransaction,
  type CatalogDatabase,
  type CatalogTransaction,
} from '../index';

const mockDb = {
  select: vi.fn(),
  selectDistinct: vi.fn(),
  selectDistinctOn: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  transaction: vi.fn(),
};

vi.mock('@findeg/db/connection', () => ({ db: mockDb }));

function makeTx(): CatalogTransaction {
  return {
    select: vi.fn(),
    selectDistinct: vi.fn(),
    selectDistinctOn: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    rollback: vi.fn(),
  } as unknown as CatalogTransaction;
}

describe('catalog database helpers', () => {
  it('distinguishes transactions from database handles and resolves lazily', async () => {
    const tx = makeTx();
    expect(isCatalogTransaction(tx)).toBe(true);
    expect(isCatalogTransaction(mockDb as unknown as CatalogDatabase)).toBe(false);
    expect(await resolveCatalogExecutor(tx)).toBe(tx);
    expect(await resolveCatalogDatabase()).toBe(mockDb);
    expect(await resolveCatalogExecutor()).toBe(mockDb);
  });

  it('supports callback-only, reused-tx, explicit-db, and missing-callback guards', async () => {
    const tx = makeTx();
    expect(await withCatalogTransaction(tx, (active) => Promise.resolve(active))).toBe(tx);

    const db = {
      ...mockDb,
      transaction: vi.fn((fn: (inner: CatalogTransaction) => Promise<string>) => fn(tx)),
    } as unknown as CatalogDatabase;
    expect(
      await withCatalogTransaction(db, (active) => Promise.resolve(active === tx ? 'ok' : 'no')),
    ).toBe('ok');

    mockDb.transaction.mockImplementationOnce(
      (fn: (inner: CatalogTransaction) => Promise<number>) => fn(tx),
    );
    expect(await withCatalogTransaction(() => Promise.resolve(42))).toBe(42);

    await expect(
      (withCatalogTransaction as unknown as (exec: CatalogTransaction) => Promise<void>)(tx),
    ).rejects.toThrow('withCatalogTransaction requires a callback function');
  });
});
