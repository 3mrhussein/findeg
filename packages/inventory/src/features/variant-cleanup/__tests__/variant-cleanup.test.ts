import { describe, expect, it, vi } from 'vitest';
import { VariantHasStockReservationsError, cleanupDeletedVariantStock } from '../index';

function fakeTx(reservedVariantIds: number[]) {
  const deletedTables: unknown[] = [];
  const selectChain = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockResolvedValue(reservedVariantIds.map((variantId) => ({ variantId }))),
  };
  const tx = {
    selectDistinct: vi.fn().mockReturnValue(selectChain),
    delete: vi.fn((table: unknown) => {
      deletedTables.push(table);
      return { where: vi.fn().mockResolvedValue(undefined) };
    }),
  };
  return { tx: tx as never, deletedTables, raw: tx };
}

describe('cleanupDeletedVariantStock', () => {
  it('does nothing when variantIds is empty', async () => {
    const { tx, raw } = fakeTx([]);
    await cleanupDeletedVariantStock([], tx);
    expect(raw.selectDistinct).not.toHaveBeenCalled();
    expect(raw.delete).not.toHaveBeenCalled();
  });

  it('throws VariantHasStockReservationsError and deletes nothing when reservations exist', async () => {
    const { tx, raw } = fakeTx([12, 15]);
    const err = await cleanupDeletedVariantStock([12, 15, 20], tx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VariantHasStockReservationsError);
    expect((err as VariantHasStockReservationsError).variantIds).toEqual([12, 15]);
    expect((err as Error).message).toContain('#12');
    expect((err as Error).message).toContain('#15');
    expect((err as Error).message).toContain('stock reservations');
    expect(raw.delete).not.toHaveBeenCalled();
  });

  it('deletes stock movements and inventory balances when no reservations exist', async () => {
    const { tx, deletedTables } = fakeTx([]);
    await cleanupDeletedVariantStock([10, 11], tx);
    expect(deletedTables).toHaveLength(2);
  });
});
