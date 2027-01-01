import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '@findeg/domain-errors';
import {
  deleteUnusedVariantBalances,
  getVariantIdsWithStockHistory,
  VariantHasInventoryHistoryError,
  type InventoryTransaction,
} from '../index';

function fakeTx(options: {
  movements?: Array<{ variantId: number }>;
  reservations?: Array<{ variantId: number }>;
}) {
  const calls: string[] = [];
  const lockFor = vi.fn(() => {
    calls.push('lock');
    return Promise.resolve([]);
  });
  const selectOrderBy = vi.fn(() => ({ for: lockFor }));
  const selectWhere = vi.fn((_condition: unknown) => {
    const step = calls.length;
    if (step === 0) {
      return { orderBy: selectOrderBy };
    }
    if (step === 1) {
      calls.push('movements');
      return Promise.resolve(options.movements ?? []);
    }
    calls.push('reservations');
    return Promise.resolve(options.reservations ?? []);
  });
  const selectFrom = vi.fn(() => ({ where: selectWhere }));
  const select = vi.fn(() => ({ from: selectFrom }));

  const deleteWhere = vi.fn(() => {
    calls.push('delete');
    return Promise.resolve(undefined);
  });
  const del = vi.fn(() => ({ where: deleteWhere }));

  return {
    tx: { select, delete: del } as unknown as InventoryTransaction,
    select,
    selectOrderBy,
    lockFor,
    del,
    deleteWhere,
    calls,
  };
}

describe('deleteUnusedVariantBalances', () => {
  it('returns cleanly without querying when variantIds is empty', async () => {
    const { tx, select, del } = fakeTx({});

    await deleteUnusedVariantBalances(tx, []);

    expect(select).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it('locks balances, checks movements and reservations, and deletes unused balances', async () => {
    const { tx, select, selectOrderBy, lockFor, del, deleteWhere, calls } = fakeTx({});

    await deleteUnusedVariantBalances(tx, [9, 3, 9]);

    expect(select).toHaveBeenCalledTimes(3);
    expect(selectOrderBy).toHaveBeenCalledTimes(1);
    expect(lockFor).toHaveBeenCalledWith('update');
    expect(del).toHaveBeenCalledTimes(1);
    expect(deleteWhere).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['lock', 'movements', 'reservations', 'delete']);
  });

  it('throws VariantHasInventoryHistoryError without deleting when stock movements exist', async () => {
    const { tx, del } = fakeTx({ movements: [{ variantId: 5 }] });

    await expect(deleteUnusedVariantBalances(tx, [5])).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(VariantHasInventoryHistoryError);
      expect(error).toBeInstanceOf(DomainError);
      const err = error as VariantHasInventoryHistoryError;
      expect(err.getStatusCode()).toBe(409);
      expect(err.variantIds).toEqual([5]);
      return true;
    });
    expect(del).not.toHaveBeenCalled();
  });

  it('throws VariantHasInventoryHistoryError without deleting when stock reservations exist', async () => {
    const { tx, del } = fakeTx({
      reservations: [{ variantId: 8 }],
    });

    await expect(deleteUnusedVariantBalances(tx, [8, 5])).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(VariantHasInventoryHistoryError);
      expect(error).toBeInstanceOf(DomainError);
      const err = error as VariantHasInventoryHistoryError;
      expect(err.getStatusCode()).toBe(409);
      expect(err.variantIds).toEqual([8]);
      return true;
    });
    expect(del).not.toHaveBeenCalled();
  });

  it('deduplicates and sorts referenced variant ids across movements and reservations', async () => {
    const { tx, del } = fakeTx({
      movements: [{ variantId: 5 }],
      reservations: [{ variantId: 5 }, { variantId: 8 }],
    });

    await expect(deleteUnusedVariantBalances(tx, [8, 5])).rejects.toSatisfy((error: unknown) => {
      const err = error as VariantHasInventoryHistoryError;
      expect(err.variantIds).toEqual([5, 8]);
      return true;
    });
    expect(del).not.toHaveBeenCalled();
  });
});

describe('getVariantIdsWithStockHistory', () => {
  it('returns an empty set without querying when variantIds is empty', async () => {
    const { tx, select } = fakeTx({});
    const result = await getVariantIdsWithStockHistory([], tx);
    expect(result).toEqual(new Set());
    expect(select).not.toHaveBeenCalled();
  });

  it('returns deduplicated variant ids present in stock movements or reservations', async () => {
    let step = 0;
    const select = vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => {
          step += 1;
          return Promise.resolve(
            step === 1
              ? [{ variantId: 5 }, { variantId: 5 }]
              : [{ variantId: 8 }, { variantId: 5 }],
          );
        }),
      })),
    }));
    const executor = { select } as unknown as InventoryTransaction;

    const result = await getVariantIdsWithStockHistory([8, 5, 2], executor);

    expect(select).toHaveBeenCalledTimes(2);
    expect(result).toEqual(new Set([5, 8]));
  });
});
