import { describe, expect, it, vi } from 'vitest';
import { copyListOffer, deleteListOffer, getListOffer, upsertListOffer } from '../index';
import type { PricingReadExecutor, PricingTransaction } from '../../../helpers/database';

const NOW = new Date('2027-01-01T00:00:00.000Z');
const SAMPLE_OFFER = {
  listId: 11,
  basisPoints: 1500,
  startsAt: new Date('2026-12-01T00:00:00.000Z'),
  endsAt: new Date('2027-06-01T00:00:00.000Z'),
  updatedAt: NOW,
};

describe('pricing list-offers', () => {
  it('reads a list offer without locking by default and uses FOR SHARE when requested', async () => {
    const forFn = vi.fn().mockResolvedValue([SAMPLE_OFFER]);
    const where = vi.fn().mockReturnValue({ for: forFn });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PricingReadExecutor;

    expect(await getListOffer(executor, 11, { lock: 'share' })).toEqual(SAMPLE_OFFER);
    expect(forFn).toHaveBeenCalledWith('share');

    const wherePlain = vi.fn().mockResolvedValue([SAMPLE_OFFER]);
    const plainExecutor = {
      select: vi.fn().mockReturnValue({ from: vi.fn().mockReturnValue({ where: wherePlain }) }),
    } as unknown as PricingReadExecutor;
    expect(await getListOffer(plainExecutor, 11)).toEqual(SAMPLE_OFFER);
  });

  it('upserts a list offer and throws if returning() yields no row', async () => {
    const returning = vi.fn().mockResolvedValueOnce([SAMPLE_OFFER]).mockResolvedValueOnce([]);
    const onConflictDoUpdate = vi.fn().mockReturnValue({ returning });
    const values = vi.fn().mockReturnValue({ onConflictDoUpdate });
    const insert = vi.fn().mockReturnValue({ values });
    const tx = { insert } as unknown as PricingTransaction;

    const terms = {
      basisPoints: 1500,
      startsAt: SAMPLE_OFFER.startsAt,
      endsAt: SAMPLE_OFFER.endsAt,
    };
    expect(await upsertListOffer(tx, 11, terms, NOW)).toEqual(SAMPLE_OFFER);
    await expect(upsertListOffer(tx, 11, terms, NOW)).rejects.toThrow(
      'Failed to upsert pricing.list_offers row for list 11',
    );
  });

  it('deletes a list offer by listId', async () => {
    const where = vi.fn().mockResolvedValue(undefined);
    const del = vi.fn().mockReturnValue({ where });
    const tx = { delete: del } as unknown as PricingTransaction;

    await deleteListOffer(tx, 11);
    expect(del).toHaveBeenCalledOnce();
    expect(where).toHaveBeenCalledOnce();
  });

  it('copies an offer only when the source list has one', async () => {
    const whereEmpty = vi.fn().mockResolvedValue([]);
    const insert = vi.fn();
    const emptyTx = {
      select: vi.fn().mockReturnValue({ from: vi.fn().mockReturnValue({ where: whereEmpty }) }),
      insert,
    } as unknown as PricingTransaction;

    await copyListOffer(emptyTx, 11, 12, NOW);
    expect(insert).not.toHaveBeenCalled();

    const returning = vi.fn().mockResolvedValue([{ ...SAMPLE_OFFER, listId: 12 }]);
    const onConflictDoUpdate = vi.fn().mockReturnValue({ returning });
    const values = vi.fn().mockReturnValue({ onConflictDoUpdate });
    const insertWithRow = vi.fn().mockReturnValue({ values });
    const txWithRow = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([SAMPLE_OFFER]) }),
      }),
      insert: insertWithRow,
    } as unknown as PricingTransaction;

    await copyListOffer(txWithRow, 11, 12, NOW);
    expect(values).toHaveBeenCalledWith({
      listId: 12,
      basisPoints: SAMPLE_OFFER.basisPoints,
      startsAt: SAMPLE_OFFER.startsAt,
      endsAt: SAMPLE_OFFER.endsAt,
      updatedAt: NOW,
    });
  });
});
