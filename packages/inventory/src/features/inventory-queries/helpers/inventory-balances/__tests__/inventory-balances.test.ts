import { beforeEach, describe, expect, it, vi } from 'vitest';

const getVariantsByIds = vi.hoisted(() => vi.fn());
vi.mock('@findeg/catalog', () => ({ getVariantsByIds }));

import {
  adjustStock,
  getAllBalances,
  getBalance,
  getLowStock,
  releaseReservation,
  reserveStock,
} from '../index';
import type { InventoryExecutor, InventoryQueryTransaction } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const method of [
    'from',
    'innerJoin',
    'where',
    'groupBy',
    'orderBy',
    'limit',
    'for',
    'values',
    'onConflictDoNothing',
    'set',
    'as',
  ]) {
    obj[method] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('inventory-balances queries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('gets a single balance with and without warehouse filter and handles missing rows', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(
          chain([
            {
              variantId: 1,
              warehouseId: 2,
              warehouseCode: 'MAIN',
              warehouseName: 'Main',
              isActive: true,
              onHand: 10,
              reserved: 3,
            },
          ]),
        )
        .mockReturnValueOnce(
          chain([
            {
              variantId: 1,
              warehouseId: 2,
              warehouseCode: 'MAIN',
              warehouseName: 'Main',
              isActive: true,
              onHand: 5,
              reserved: 1,
            },
          ]),
        ),
    } as unknown as InventoryExecutor;

    expect(await getBalance(1, undefined, exec)).toBeNull();
    expect(await getBalance(1, 2, exec)).toMatchObject({ available: 7, warehouseCode: 'MAIN' });
    expect(await getAllBalances(1, exec)).toHaveLength(1);
  });

  it('adjusts stock, reserves stock (ok & insufficient), and releases reservations inside tx', async () => {
    const tx = {
      rollback: vi.fn(),
      insert: vi.fn().mockImplementation(() => chain(undefined)),
      update: vi.fn().mockImplementation(() => chain(undefined)),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ variantId: 1, warehouseId: 2, onHand: 5, reserved: 1 }]))
        .mockReturnValueOnce(chain([{ id: 2, name: 'Main', isActive: true }])),
    } as unknown as InventoryQueryTransaction;

    await adjustStock(1, 2, { movementType: 'adjustment', quantity: 5 }, tx);
    expect(await reserveStock(1, 2, 3, 'ord-1', tx)).toBe(false);
    expect(await reserveStock(1, 2, 3, 'ord-1', tx)).toBe(true);
    await releaseReservation(1, 2, 3, 'ord-1', tx);

    expect(tx.insert).toHaveBeenCalled();
    expect(tx.update).toHaveBeenCalled();
  });

  it('returns low-stock rows hydrated via @findeg/catalog and handles empty or missing variants', async () => {
    const emptyExec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({ variantId: 'av.variantId', available: 'av.available' }))
        .mockReturnValueOnce(chain([])),
    } as unknown as InventoryExecutor;
    expect(await getLowStock(5, emptyExec)).toEqual([]);
    expect(getVariantsByIds).not.toHaveBeenCalled();

    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({ variantId: 'av.variantId', available: 'av.available' }))
        .mockReturnValueOnce(
          chain([
            {
              variantId: 10,
              balance: { variantId: 10, warehouseId: 1, onHand: 3, reserved: 0 },
              warehouseCode: 'A',
              warehouseName: 'A',
              isActive: true,
              available: 3,
            },
            {
              variantId: 99,
              balance: { variantId: 99, warehouseId: 1, onHand: 2, reserved: 0 },
              warehouseCode: 'A',
              warehouseName: 'A',
              isActive: true,
              available: 2,
            },
          ]),
        ),
    } as unknown as InventoryExecutor;
    getVariantsByIds.mockResolvedValue([{ id: 10, productId: 5 }]);

    const results = await getLowStock(5, exec);
    expect(getVariantsByIds).toHaveBeenCalledWith([10, 99]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ variant: { id: 10, productId: 5 }, available: 3 });
  });
});
