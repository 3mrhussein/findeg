import { describe, expect, it, vi } from 'vitest';
import {
  VariantReferencedByPublishedSupplyListError,
  cleanupDeletedVariantSupplyLists,
} from '../index';

function fakeTx(frozenVariantIds: Array<number | null>) {
  const selectDistinctChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockResolvedValue(frozenVariantIds.map((variantId) => ({ variantId }))),
  };
  const selectSubquery = {
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnValue('DRAFT_LIST_IDS_SUBQUERY'),
  };
  const setCalls: unknown[] = [];
  const updateChain = {
    set: vi.fn((values: unknown) => {
      setCalls.push(values);
      return { where: vi.fn().mockResolvedValue(undefined) };
    }),
  };
  const tx = {
    selectDistinct: vi.fn().mockReturnValue(selectDistinctChain),
    select: vi.fn().mockReturnValue(selectSubquery),
    update: vi.fn().mockReturnValue(updateChain),
  };
  return { tx: tx as never, raw: tx, setCalls };
}

describe('cleanupDeletedVariantSupplyLists', () => {
  it('does nothing when variantIds is empty', async () => {
    const { tx, raw } = fakeTx([]);
    await cleanupDeletedVariantSupplyLists([], tx);
    expect(raw.selectDistinct).not.toHaveBeenCalled();
    expect(raw.update).not.toHaveBeenCalled();
  });

  it('throws VariantReferencedByPublishedSupplyListError and updates nothing when frozen lists match', async () => {
    const { tx, raw } = fakeTx([7, 9]);
    const err = await cleanupDeletedVariantSupplyLists([7, 8, 9], tx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VariantReferencedByPublishedSupplyListError);
    expect((err as VariantReferencedByPublishedSupplyListError).variantIds).toEqual([7, 9]);
    expect((err as Error).message).toContain('#7');
    expect((err as Error).message).toContain('#9');
    expect((err as Error).message).toContain('published or archived');
    expect(raw.update).not.toHaveBeenCalled();
  });

  it('clears variantId on draft list items when no published or archived list matches', async () => {
    const { tx, raw, setCalls } = fakeTx([]);
    await cleanupDeletedVariantSupplyLists([5, 6], tx);
    expect(raw.update).toHaveBeenCalledTimes(1);
    expect(setCalls).toEqual([{ variantId: null }]);
  });
});
