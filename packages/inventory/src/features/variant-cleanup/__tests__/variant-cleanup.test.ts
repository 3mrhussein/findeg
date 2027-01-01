import { describe, expect, it, vi } from 'vitest';
import { VariantHasStockReservationsError, cleanupDeletedVariantStock } from '../index';

function fakeTx(reservedVariantIds: number[]) {
  const deletedTables: unknown[] = [];
  const callOrder: string[] = [];
  const lockChain = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    for: vi.fn().mockImplementation(() => {
      callOrder.push('lock');
      return Promise.resolve([]);
    }),
  };
  const selectChain = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockImplementation(() => {
      callOrder.push('check');
      return Promise.resolve(reservedVariantIds.map((variantId) => ({ variantId })));
    }),
  };
  const tx = {
    select: vi.fn().mockReturnValue(lockChain),
    selectDistinct: vi.fn().mockReturnValue(selectChain),
    delete: vi.fn((table: unknown) => {
      deletedTables.push(table);
      return { where: vi.fn().mockResolvedValue(undefined) };
    }),
  };
  return { tx: tx as never, deletedTables, callOrder, lockChain, raw: tx };
}

describe('cleanupDeletedVariantStock', () => {
  it('does nothing when variantIds is empty', async () => {
    const { tx, raw } = fakeTx([]);
    await cleanupDeletedVariantStock([], tx);
    expect(raw.select).not.toHaveBeenCalled();
    expect(raw.selectDistinct).not.toHaveBeenCalled();
    expect(raw.delete).not.toHaveBeenCalled();
  });

  it('throws VariantHasStockReservationsError and deletes nothing when reservations exist', async () => {
    const { tx, callOrder, lockChain, raw } = fakeTx([12, 15]);
    const err = await cleanupDeletedVariantStock([12, 15, 20], tx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VariantHasStockReservationsError);
    expect((err as VariantHasStockReservationsError).variantIds).toEqual([12, 15]);
    expect((err as Error).message).toContain('#12');
    expect((err as Error).message).toContain('#15');
    expect((err as Error).message).toContain('stock reservations');
    expect(lockChain.for).toHaveBeenCalledWith('update');
    expect(callOrder).toEqual(['lock', 'check']);
    expect(raw.delete).not.toHaveBeenCalled();
  });

  it('deletes stock movements and inventory balances when no reservations exist', async () => {
    const { tx, callOrder, deletedTables } = fakeTx([]);
    await cleanupDeletedVariantStock([10, 11], tx);
    expect(callOrder).toEqual(['lock', 'check']);
    expect(deletedTables).toHaveLength(2);
  });
});
