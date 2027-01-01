import { describe, expect, it, vi } from 'vitest';
import {
  consumeOrderStock,
  releaseOrderStock,
  reserve,
  StockReservationStateError,
} from '../index';
import type { InventoryQueryTransaction } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const method of ['from', 'where', 'orderBy', 'for', 'limit', 'values', 'set']) {
    obj[method] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

function makeTx(selectResults: unknown[]) {
  const queue = [...selectResults];
  return {
    rollback: vi.fn(),
    select: vi.fn().mockImplementation(() => chain(queue.shift() ?? [])),
    selectDistinct: vi.fn().mockImplementation(() => chain(queue.shift() ?? [])),
    insert: vi.fn().mockImplementation(() => chain(undefined)),
    update: vi.fn().mockImplementation(() => chain(undefined)),
  } as unknown as InventoryQueryTransaction;
}

describe('stock-reservations queries', () => {
  it('validates quantities and handles empty lines', async () => {
    const tx = makeTx([]);
    expect(await reserve(tx, 1, [])).toEqual({ ok: true, data: [] });
    await expect(reserve(tx, 1, [{ variantId: 1, quantity: 0 }])).rejects.toThrow(
      /positive integer|1 to 999/i,
    );
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('rejects duplicate reservation attempts for an order that already has reservation rows', async () => {
    const tx = makeTx([[{ id: 42 }]]);
    await expect(reserve(tx, 10, [{ variantId: 1, quantity: 2 }])).rejects.toThrow(
      /already exist.*10/i,
    );
    expect(tx.select).toHaveBeenCalledTimes(1);
    expect(tx.insert).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('locks, delegates allocation to domain allocateStock, and returns INVENTORY_INSUFFICIENT_STOCK without writing on shortage', async () => {
    const okTx = makeTx([
      [],
      [
        { variantId: 1, warehouseId: 2, onHand: 3, reserved: 1 },
        { variantId: 1, warehouseId: 1, onHand: 2, reserved: 0 },
      ],
      [],
    ]);
    const reserved = await reserve(okTx, 10, [
      { variantId: 1, quantity: 2 },
      { variantId: 1, quantity: 1 },
    ]);
    expect(reserved).toEqual({
      ok: true,
      data: [
        { variantId: 1, warehouseId: 1, quantity: 2 },
        { variantId: 1, warehouseId: 2, quantity: 1 },
      ],
    });
    expect(okTx.insert).toHaveBeenCalledTimes(2);

    const shortTx = makeTx([[], [{ variantId: 1, warehouseId: 1, onHand: 1, reserved: 0 }], []]);
    const shortage = await reserve(shortTx, 11, [{ variantId: 1, quantity: 3 }]);
    expect(shortage).toEqual({
      ok: false,
      error: {
        code: 'INVENTORY_INSUFFICIENT_STOCK',
        details: { shortfalls: [{ variantId: 1, requested: 3, available: 1 }] },
      },
    });
    expect(shortTx.insert).not.toHaveBeenCalled();
    expect(shortTx.update).not.toHaveBeenCalled();
  });

  it('consumes and releases idempotently and rejects conflicting settlement', async () => {
    const emptyTx = makeTx([[]]);
    expect(await consumeOrderStock(1, emptyTx)).toBe(false);

    const alreadyConsumedTx = makeTx([
      [{ variantId: 1, warehouseId: 2, quantity: 1 }],
      [{ id: 99 }],
      [{ movementType: 'consume' }],
    ]);
    expect(await consumeOrderStock(1, alreadyConsumedTx)).toBe(false);

    const conflictTx = makeTx([
      [{ variantId: 1, warehouseId: 2, quantity: 1 }],
      [{ id: 99 }],
      [{ movementType: 'release' }],
    ]);
    await expect(consumeOrderStock(1, conflictTx)).rejects.toBeInstanceOf(
      StockReservationStateError,
    );

    const settleConsumeTx = makeTx([
      [{ variantId: 1, warehouseId: 2, quantity: 2 }],
      [{ id: 99 }],
      [],
    ]);
    expect(await consumeOrderStock(2, settleConsumeTx)).toBe(true);

    const settleReleaseTx = makeTx([
      [{ variantId: 1, warehouseId: 2, quantity: 2 }],
      [{ id: 99 }],
      [],
    ]);
    expect(await releaseOrderStock(3, settleReleaseTx)).toBe(true);
  });
});
