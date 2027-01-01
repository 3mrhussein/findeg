import { beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '@findeg/domain-errors';
import type { InventoryQueryTransaction } from '../../../helpers/database';

const dbStock = vi.hoisted(() => ({
  reserve: vi.fn(),
  consumeOrderStock: vi.fn(),
  releaseOrderStock: vi.fn(),
}));

vi.mock('../../inventory-queries/helpers/stock-reservations', () => ({
  reserve: dbStock.reserve,
  consumeOrderStock: dbStock.consumeOrderStock,
  releaseOrderStock: dbStock.releaseOrderStock,
  StockReservationStateError: class StockReservationStateError extends Error {},
}));

import {
  consumeOrderStock,
  releaseOrderStock,
  reserve,
  StockReservationStateError,
} from '../index';

const tx = { kind: 'fake-tx' } as unknown as InventoryQueryTransaction;

describe('order-stock helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('re-exports StockReservationStateError', () => {
    expect(new StockReservationStateError(42, 'consume')).toBeInstanceOf(Error);
  });

  it('delegates reserve to the db query with the caller transaction first', async () => {
    const reserved = ok([{ variantId: 1, warehouseId: 2, quantity: 2 }]);
    dbStock.reserve.mockResolvedValue(reserved);

    const result = await reserve(tx, 42, [{ variantId: 1, quantity: 2 }]);

    expect(result).toEqual(reserved);
    expect(dbStock.reserve).toHaveBeenCalledWith(tx, 42, [{ variantId: 1, quantity: 2 }]);
  });

  it('propagates INVENTORY_INSUFFICIENT_STOCK results from reserve', async () => {
    const shortage = err('INVENTORY_INSUFFICIENT_STOCK' as const, {
      shortfalls: [{ variantId: 1, requested: 3, available: 1 }],
    });
    dbStock.reserve.mockResolvedValue(shortage);

    await expect(reserve(tx, 42, [{ variantId: 1, quantity: 3 }])).resolves.toEqual(shortage);
  });

  it('delegates consumeOrderStock to the db query with the caller transaction', async () => {
    dbStock.consumeOrderStock.mockResolvedValue(true);

    const result = await consumeOrderStock(42, tx);

    expect(result).toBe(true);
    expect(dbStock.consumeOrderStock).toHaveBeenCalledWith(42, tx);
  });

  it('delegates releaseOrderStock to the db query with the caller transaction', async () => {
    dbStock.releaseOrderStock.mockResolvedValue(true);

    const result = await releaseOrderStock(42, tx);

    expect(result).toBe(true);
    expect(dbStock.releaseOrderStock).toHaveBeenCalledWith(42, tx);
  });
});
