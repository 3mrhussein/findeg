import { describe, expect, it, vi } from 'vitest';

const catalogMocks = vi.hoisted(() => ({
  getProductsByIds: vi.fn(),
  getVariantsByIds: vi.fn(),
}));
const schoolListMocks = vi.hoisted(() => ({
  getSupplyListsByIds: vi.fn(),
  getSupplyListItemsByIds: vi.fn(),
}));

vi.mock('@findeg/catalog', () => catalogMocks);
vi.mock('@findeg/school-lists', () => schoolListMocks);

import {
  getAttributedOrderTotals,
  getFirstAttributedOrderMonth,
  listAttributedOrders,
  listAttributedSalesRows,
} from '../index';
import type { OrderReadExecutor } from '../../../../../helpers/database';

function chainable(result: unknown) {
  const promise = Promise.resolve(result);
  const obj = Object.assign(promise, {
    from: vi.fn(() => obj),
    innerJoin: vi.fn(() => obj),
    where: vi.fn(() => obj),
    groupBy: vi.fn(() => obj),
    orderBy: vi.fn(() => obj),
  });
  return obj;
}

describe('partner-sales queries', () => {
  const filter = {
    businessPartnerId: 5,
    from: '2026-10-01',
    to: '2026-10-31',
    timeZone: 'Africa/Cairo',
    orderStatuses: ['delivered'] as const,
    paymentStatuses: ['paid'] as const,
  };

  it('reads attributed orders, totals, first month, and hydrated/nullable sales rows', async () => {
    const attributed = await listAttributedOrders(
      {
        select: vi.fn().mockReturnValue(
          chainable([
            {
              id: 1,
              orderReference: 'FE-000001',
              status: 'delivered',
              paymentStatus: 'paid',
              acceptedAt: new Date(),
              schoolSupplyListId: 7,
              schoolSupplyListPublicCode: 'CODE',
              grossPiasters: '1000',
              discountPiasters: '100',
              chargedPiasters: '900',
            },
            {
              id: 2,
              orderReference: 'FE-000002',
              status: 'delivered',
              paymentStatus: 'paid',
              acceptedAt: new Date(),
              schoolSupplyListId: null,
              schoolSupplyListPublicCode: null,
              grossPiasters: '0',
              discountPiasters: '0',
              chargedPiasters: '0',
            },
          ]),
        ),
      } as unknown as OrderReadExecutor,
      filter,
    );
    expect(attributed[0]?.chargedPiasters).toBe(900n);
    expect(attributed[1]?.schoolSupplyListId).toBe(0);

    expect(
      await getAttributedOrderTotals(
        {
          select: vi.fn().mockReturnValue(chainable([])),
        } as unknown as OrderReadExecutor,
        { businessPartnerId: 5, from: '2026-10-01', to: '2026-10-31', timeZone: 'Africa/Cairo' },
      ),
    ).toEqual({
      orderCount: 0,
      grossPiasters: 0n,
      discountPiasters: 0n,
      chargedPiasters: 0n,
    });

    expect(
      await getFirstAttributedOrderMonth(
        { select: vi.fn().mockReturnValue(chainable([])) } as unknown as OrderReadExecutor,
        5,
        'Africa/Cairo',
      ),
    ).toBeNull();

    expect(
      await listAttributedSalesRows(
        { select: vi.fn().mockReturnValue(chainable([])) } as unknown as OrderReadExecutor,
        filter,
      ),
    ).toEqual([]);

    schoolListMocks.getSupplyListsByIds.mockResolvedValue([
      { id: 7, localizedTitle: { en: 'G1' } },
    ]);
    schoolListMocks.getSupplyListItemsByIds.mockResolvedValue([
      { id: 8, localizedLabel: { en: 'Pen' } },
    ]);
    catalogMocks.getProductsByIds.mockResolvedValue([{ id: 9, localizedName: { en: 'Blue Pen' } }]);
    catalogMocks.getVariantsByIds.mockResolvedValue([{ id: 10, localizedLabel: { en: 'Fine' } }]);
    const salesRows = await listAttributedSalesRows(
      {
        select: vi.fn().mockReturnValue(
          chainable([
            {
              listId: 7,
              listItemId: 8,
              variantId: 10,
              productId: 9,
              productNameSnapshot: 'Snap',
              variantLabelSnapshot: null,
              quantity: 3,
              chargedPiasters: '300',
              orderCount: 2,
            },
            {
              listId: null,
              listItemId: null,
              variantId: null,
              productId: null,
              productNameSnapshot: null,
              variantLabelSnapshot: null,
              quantity: 1,
              chargedPiasters: '50',
              orderCount: 1,
            },
          ]),
        ),
      } as unknown as OrderReadExecutor,
      filter,
    );
    expect(salesRows).toHaveLength(2);
    expect(salesRows[0]).toMatchObject({
      listTitle: { en: 'G1' },
      listItemLabel: { en: 'Pen' },
      productName: { en: 'Blue Pen' },
      variantLabel: { en: 'Fine' },
    });
    expect(salesRows[1]).toMatchObject({
      listTitle: null,
      listItemLabel: null,
      productName: null,
      variantLabel: null,
    });
  });
});
