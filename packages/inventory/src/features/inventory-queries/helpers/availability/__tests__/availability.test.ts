import { describe, expect, it, vi } from 'vitest';
import {
  getAvailableQuantitiesByVariantIds,
  getInStockVariantIds,
  getStockFactsByVariantIds,
  getStockTotalsByVariantIds,
} from '../index';
import type { InventoryExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const method of ['from', 'innerJoin', 'where', 'groupBy', 'as']) {
    obj[method] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('inventory availability queries', () => {
  it('returns empty collections immediately for empty variant id lists', async () => {
    const exec = { select: vi.fn() } as unknown as InventoryExecutor;
    expect(await getAvailableQuantitiesByVariantIds([], exec)).toEqual(new Map());
    expect(await getStockTotalsByVariantIds([], exec)).toEqual(new Map());
    expect(await getStockFactsByVariantIds([], exec)).toEqual({ balances: [], warehouses: [] });
    expect(exec.select).not.toHaveBeenCalled();
  });

  it('maps available quantities and stock totals by variant id', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([{ variantId: 1, available: 5 }]))
        .mockReturnValueOnce(chain([{ variantId: 2, available: 3 }])),
    } as unknown as InventoryExecutor;

    expect(await getAvailableQuantitiesByVariantIds([1], exec)).toEqual(new Map([[1, 5]]));
    expect(await getStockTotalsByVariantIds([2], exec)).toEqual(new Map([[2, 3]]));
  });

  it('lists in-stock variant ids and deduplicates warehouses in stock facts', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({ variantId: 'av.variantId', available: 'av.available' }))
        .mockReturnValueOnce(chain([{ variantId: 10 }, { variantId: 20 }]))
        .mockReturnValueOnce(
          chain([
            {
              balance: { variantId: 1, warehouseId: 2, onHand: 4, reserved: 1 },
              warehouse: { id: 2, name: 'Main', isActive: true },
            },
            {
              balance: { variantId: 3, warehouseId: 2, onHand: 2, reserved: 0 },
              warehouse: { id: 2, name: 'Main', isActive: true },
            },
          ]),
        ),
    } as unknown as InventoryExecutor;

    expect(await getInStockVariantIds(exec)).toEqual([10, 20]);
    const facts = await getStockFactsByVariantIds([1, 3], exec);
    expect(facts.balances).toHaveLength(2);
    expect(facts.warehouses).toEqual([{ id: 2, name: 'Main', status: 'active' }]);
  });
});
