import { describe, expect, it, vi } from 'vitest';
import {
  consumeOrderStock,
  InsufficientStockError,
  lockOrderStock,
  persistOrderStock,
  releaseOrderStock,
  reserveOrderStock,
  StockReservationStateError,
} from '../index';
import type { InventoryQueryTransaction } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const method of ['from', 'where', 'orderBy', 'for', 'values', 'set']) {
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
    expect(await reserveOrderStock(1, [], tx)).toEqual([]);
    await expect(reserveOrderStock(1, [{ variantId: 1, quantity: 0 }], tx)).rejects.toThrow(
      RangeError,
    );
    await persistOrderStock(1, [], tx);
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('locks, aggregates, reserves, and throws InsufficientStockError on shortfall', async () => {
    const okTx = makeTx([
      [
        { variantId: 1, warehouseId: 1, onHand: 2, reserved: 0 },
        { variantId: 1, warehouseId: 2, onHand: 3, reserved: 1 },
      ],
      [],
    ]);
    const reserved = await reserveOrderStock(
      10,
      [
        { variantId: 1, quantity: 2 },
        { variantId: 1, quantity: 1 },
      ],
      okTx,
    );
    expect(reserved).toEqual([
      { variantId: 1, warehouseId: 1, quantity: 2 },
      { variantId: 1, warehouseId: 2, quantity: 1 },
    ]);

    const shortTx = makeTx([[{ variantId: 1, warehouseId: 1, onHand: 1, reserved: 0 }], []]);
    await expect(
      reserveOrderStock(11, [{ variantId: 1, quantity: 3 }], shortTx),
    ).rejects.toBeInstanceOf(InsufficientStockError);

    const directLockTx = makeTx([[], []]);
    expect(await lockOrderStock([1], directLockTx)).toEqual([]);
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
