import { describe, expect, it, vi } from 'vitest';
import { audit, flags, outbox, PLATFORM_ERROR_CODES, timers, withTransaction } from '../index';
import { computeBackoffSeconds, isPlatformTransaction } from '../helpers';
import type { PlatformDatabase, PlatformTransaction } from '../types';

const mockDb = {
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  transaction: vi.fn(),
};

vi.mock('@findeg/db/connection', () => ({
  db: mockDb,
}));

function makeTx(): PlatformTransaction {
  return {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    rollback: vi.fn(),
  } as unknown as PlatformTransaction;
}

describe('platform root exports and helpers', () => {
  it('exports expected platform error codes and namespaces', () => {
    expect(PLATFORM_ERROR_CODES).toEqual({
      VALIDATION_INVALID_INPUT: 'VALIDATION_INVALID_INPUT',
      AUTH_UNAUTHENTICATED: 'AUTH_UNAUTHENTICATED',
      AUTH_FORBIDDEN: 'AUTH_FORBIDDEN',
    });
    expect(typeof outbox.enqueue).toBe('function');
    expect(typeof audit.record).toBe('function');
    expect(typeof timers.schedule).toBe('function');
    expect(typeof flags.get).toBe('function');
  });

  it('distinguishes transactions from database handles', () => {
    const tx = makeTx();
    const db = mockDb as unknown as PlatformDatabase;

    expect(isPlatformTransaction(tx)).toBe(true);
    expect(isPlatformTransaction(db)).toBe(false);
  });

  it('reuses an existing transaction inside withTransaction', async () => {
    const tx = makeTx();
    const result = await withTransaction(tx, (activeTx) => {
      expect(activeTx).toBe(tx);
      return Promise.resolve('reused');
    });
    expect(result).toBe('reused');
  });

  it('starts a new transaction on an explicit database handle', async () => {
    const tx = makeTx();
    const transaction = vi.fn(async (fn: (inner: PlatformTransaction) => Promise<string>) =>
      fn(tx),
    );
    const db = {
      select: vi.fn(),
      insert: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      transaction,
    } as unknown as PlatformDatabase;

    const result = await withTransaction(db, (activeTx) => {
      expect(activeTx).toBe(tx);
      return Promise.resolve('created');
    });

    expect(result).toBe('created');
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('lazily resolves the default database handle when omitted', async () => {
    const tx = makeTx();
    mockDb.transaction.mockImplementationOnce(
      async (fn: (inner: PlatformTransaction) => Promise<number>) => fn(tx),
    );

    const result = await withTransaction((activeTx) => {
      expect(activeTx).toBe(tx);
      return Promise.resolve(99);
    });

    expect(result).toBe(99);
    expect(mockDb.transaction).toHaveBeenCalledTimes(1);
  });

  it('throws when executor form is missing its callback', async () => {
    const tx = makeTx();
    await expect(
      (withTransaction as unknown as (exec: PlatformTransaction) => Promise<void>)(tx),
    ).rejects.toThrow('withTransaction requires a callback function');
  });

  it('computes capped exponential backoff in seconds', () => {
    expect(computeBackoffSeconds(0)).toBe(30);
    expect(computeBackoffSeconds(1)).toBe(30);
    expect(computeBackoffSeconds(2)).toBe(60);
    expect(computeBackoffSeconds(3)).toBe(120);
    expect(computeBackoffSeconds(20)).toBe(3600);
    expect(computeBackoffSeconds(2, 10, 15)).toBe(15);
  });
});
