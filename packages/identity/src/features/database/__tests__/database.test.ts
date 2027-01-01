import { describe, expect, it, vi } from 'vitest';
import {
  advanceAuthorizationVersion,
  isIdentityTransaction,
  resolveIdentityDatabase,
  resolveIdentityExecutor,
  withIdentityTransaction,
  type IdentityDatabase,
  type IdentityTransaction,
} from '../index';

vi.mock('@findeg/db/connection', () => ({
  db: { marker: 'default-db' },
}));

describe('identity database helpers', () => {
  it('detects transactions by rollback method', () => {
    const tx = { rollback: vi.fn() } as unknown as IdentityTransaction;
    const db = { transaction: vi.fn() } as unknown as IdentityDatabase;

    expect(isIdentityTransaction(tx)).toBe(true);
    expect(isIdentityTransaction(db)).toBe(false);
  });

  it('returns the provided executor or lazily resolves default db', async () => {
    const explicit = { select: vi.fn() } as unknown as IdentityDatabase;
    await expect(resolveIdentityExecutor(explicit)).resolves.toBe(explicit);
    await expect(resolveIdentityDatabase()).resolves.toEqual({ marker: 'default-db' });
    await expect(resolveIdentityExecutor()).resolves.toEqual({ marker: 'default-db' });
  });

  it('reuses an active transaction or opens one on a database handle', async () => {
    const tx = { rollback: vi.fn() } as unknown as IdentityTransaction;
    await expect(withIdentityTransaction(tx, (inner) => Promise.resolve(inner))).resolves.toBe(tx);

    const transaction = vi.fn((fn: (inner: IdentityTransaction) => Promise<string>) => fn(tx));
    const db = { transaction } as unknown as IdentityDatabase;
    await expect(
      withIdentityTransaction(db, (inner) => Promise.resolve(inner === tx ? 'ok' : 'no')),
    ).resolves.toBe('ok');
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('builds an authorizationVersion increment patch', () => {
    const patch = advanceAuthorizationVersion({ isActive: false });
    expect(patch.isActive).toBe(false);
    expect(patch.authorizationVersion).toBeDefined();
    expect(patch.updatedAt).toBeInstanceOf(Date);
    expect(advanceAuthorizationVersion().authorizationVersion).toBeDefined();
  });
});
