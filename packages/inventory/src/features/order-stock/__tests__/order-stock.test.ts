import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InventoryQueryTransaction } from '../../../helpers/database';

const dbStock = vi.hoisted(() => ({
  lockOrderStock: vi.fn(),
  persistOrderStock: vi.fn(),
  reserveOrderStock: vi.fn(),
  consumeOrderStock: vi.fn(),
  releaseOrderStock: vi.fn(),
}));

vi.mock('../../inventory-queries/helpers/stock-reservations', () => ({
  lockOrderStock: dbStock.lockOrderStock,
  persistOrderStock: dbStock.persistOrderStock,
  reserveOrderStock: dbStock.reserveOrderStock,
  consumeOrderStock: dbStock.consumeOrderStock,
  releaseOrderStock: dbStock.releaseOrderStock,
  InsufficientStockError: class InsufficientStockError extends Error {},
  StockReservationStateError: class StockReservationStateError extends Error {},
}));

import {
  consumeOrderStock,
  InsufficientStockError,
  lockOrderStock,
  persistOrderStock,
  releaseOrderStock,
  reserveOrderStock,
  StockReservationStateError,
} from '../index';

const tx = { kind: 'fake-tx' } as unknown as InventoryQueryTransaction;

describe('order-stock helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('re-exports the stock reservation error classes', () => {
    expect(
      new InsufficientStockError([{ variantId: 1, requested: 2, available: 1 }]),
    ).toBeInstanceOf(Error);
    expect(new StockReservationStateError(42, 'consume')).toBeInstanceOf(Error);
  });

  it('delegates lockOrderStock to the db query with the caller transaction', async () => {
    const balances = [{ variantId: 1, warehouseId: 2, onHand: 5, reserved: 1 }];
    dbStock.lockOrderStock.mockResolvedValue(balances);

    const result = await lockOrderStock([1, 2], tx);

    expect(result).toEqual(balances);
    expect(dbStock.lockOrderStock).toHaveBeenCalledWith([1, 2], tx);
  });

  it('delegates persistOrderStock to the db query with the caller transaction', async () => {
    dbStock.persistOrderStock.mockResolvedValue(undefined);
    const allocation = [{ variantId: 1, warehouseId: 2, quantity: 3 }];

    await persistOrderStock(42, allocation, tx);

    expect(dbStock.persistOrderStock).toHaveBeenCalledWith(42, allocation, tx);
  });

  it('delegates reserveOrderStock to the db query with the caller transaction', async () => {
    const reserved = [{ variantId: 1, warehouseId: 2, quantity: 2 }];
    dbStock.reserveOrderStock.mockResolvedValue(reserved);

    const result = await reserveOrderStock(42, [{ variantId: 1, quantity: 2 }], tx);

    expect(result).toEqual(reserved);
    expect(dbStock.reserveOrderStock).toHaveBeenCalledWith(42, [{ variantId: 1, quantity: 2 }], tx);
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
