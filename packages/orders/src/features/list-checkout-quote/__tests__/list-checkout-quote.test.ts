import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderTransaction } from '../../../helpers/database';
import { ListUnavailableError, SelectionInvalidError } from '../../checkout-errors/helpers';

const mocks = vi.hoisted(() => ({
  getSupplyListByPublicCode: vi.fn(),
  getSupplyListItems: vi.fn(),
  lockVariantsForShare: vi.fn(),
  findVariantCandidatesForCategory: vi.fn(),
  getVariantDisplayDetails: vi.fn(),
  getListOffer: vi.fn(),
}));

vi.mock('@findeg/school-lists', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@findeg/school-lists')>()),
  getSupplyListByPublicCode: mocks.getSupplyListByPublicCode,
  getSupplyListItems: mocks.getSupplyListItems,
}));
vi.mock('@findeg/catalog', () => ({
  lockVariantsForShare: mocks.lockVariantsForShare,
  findVariantCandidatesForCategory: mocks.findVariantCandidatesForCategory,
  getVariantDisplayDetails: mocks.getVariantDisplayDetails,
}));
vi.mock('@findeg/pricing', () => ({
  getListOffer: mocks.getListOffer,
}));

import { calculateListQuote } from '../index';

const PUBLIC_CODE = '0123456789abcdef0123456789abcdef';
const tx = {} as OrderTransaction;

const publishedList = {
  id: 1,
  status: 'published',
  publicCode: PUBLIC_CODE,
  publishedAt: new Date('2026-09-01T00:00:00Z'),
  businessPartnerId: 3,
};

const item = { id: 10, listId: 1, variantId: 2, exactItem: true, specification: null };

const displayDetail = {
  variantId: 2,
  productId: 4,
  sku: 'PEN-BLUE',
  variantLabel: { en: 'Blue' },
  productName: { en: 'Pen' },
  brandName: null,
  price: '0.10',
};

const candidate = { variantId: 2, categoryId: 8, attributes: {} };

describe('list checkout quote', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSupplyListByPublicCode.mockResolvedValue(publishedList);
    mocks.getSupplyListItems.mockResolvedValue([item]);
    mocks.lockVariantsForShare.mockResolvedValue([
      { variantId: 2, variantActive: true, productActive: true },
    ]);
    mocks.findVariantCandidatesForCategory.mockResolvedValue([candidate]);
    mocks.getVariantDisplayDetails.mockResolvedValue([displayDetail]);
    mocks.getListOffer.mockResolvedValue(undefined);
  });

  it('refuses a list that is not published', async () => {
    mocks.getSupplyListByPublicCode.mockResolvedValueOnce({ ...publishedList, status: 'draft' });
    await expect(
      calculateListQuote(
        { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 2, quantity: 1 }] },
        tx,
      ),
    ).rejects.toBeInstanceOf(ListUnavailableError);
  });

  it('reports an empty selection and unknown items by list item id', async () => {
    await expect(
      calculateListQuote({ publicCode: PUBLIC_CODE, lines: [] }, tx),
    ).rejects.toMatchObject({
      listItemIds: [],
    });

    await expect(
      calculateListQuote(
        { publicCode: PUBLIC_CODE, lines: [{ listItemId: 99, variantId: 2, quantity: 1 }] },
        tx,
      ),
    ).rejects.toMatchObject({ listItemIds: [99] });
    expect(SelectionInvalidError).toBeDefined();
  });

  it('applies the List Offer active at acceptance and attributes the list', async () => {
    mocks.getListOffer.mockResolvedValueOnce({
      listId: 1,
      basisPoints: 1000,
      startsAt: new Date('2026-09-01T00:00:00Z'),
      endsAt: null,
      updatedAt: new Date('2026-09-01T00:00:00Z'),
    });
    const calculation = await calculateListQuote(
      { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 2, quantity: 2 }] },
      tx,
      new Date('2026-10-14T10:00:00Z'),
    );
    expect(calculation.attribution.listOfferBasisPoints).toBe(1000);
    expect(calculation.quote.lines[0].discounts.length).toBeGreaterThan(0);
  });

  it('flags a selection whose variant is not eligible for the item', async () => {
    mocks.getSupplyListItems.mockResolvedValueOnce([
      {
        ...item,
        exactItem: false,
        specification: { categoryId: 99, attributes: {} },
      },
    ]);
    await expect(
      calculateListQuote(
        { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 2, quantity: 1 }] },
        tx,
      ),
    ).rejects.toMatchObject({ listItemIds: [10] });
  });

  it('flags duplicate, out-of-range and unknown selections by list item id', async () => {
    await expect(
      calculateListQuote(
        {
          publicCode: PUBLIC_CODE,
          lines: [
            { listItemId: 10, variantId: 2, quantity: 1 },
            { listItemId: 10, variantId: 2, quantity: 1 },
            { listItemId: 11, variantId: 0, quantity: 1 },
          ],
        },
        tx,
      ),
    ).rejects.toMatchObject({ listItemIds: [10, 11] });
    await expect(
      calculateListQuote(
        { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 2, quantity: 1000 }] },
        tx,
      ),
    ).rejects.toMatchObject({ listItemIds: [10] });
  });

  it('flags a selection whose variant is not in the active catalogue', async () => {
    mocks.lockVariantsForShare.mockResolvedValueOnce([]);
    await expect(
      calculateListQuote(
        { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 2, quantity: 1 }] },
        tx,
      ),
    ).rejects.toMatchObject({ listItemIds: [10] });
  });

  it('prices an eligible selection with its list attribution', async () => {
    const calculation = await calculateListQuote(
      { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 2, quantity: 2 }] },
      tx,
      new Date('2026-10-14T10:00:00Z'),
    );
    expect(calculation.attribution).toMatchObject({
      schoolSupplyListId: 1,
      schoolSupplyListPublicCode: PUBLIC_CODE,
      businessPartnerId: 3,
      listOfferBasisPoints: null,
    });
    expect(calculation.attribution.items.get(10)).toEqual({ defaultVariantId: 2, exactItem: true });
    expect(calculation.quote.lines).toEqual([
      expect.objectContaining({ variantId: 2, quantity: 2 }),
    ]);
    expect(calculation.variantMap.get(2)).toMatchObject({ productId: 4, sku: 'PEN-BLUE' });
  });

  it('rejects a pack variant substituted for a single-unit list item during re-quote', async () => {
    mocks.getSupplyListItems.mockResolvedValueOnce([
      {
        ...item,
        variantId: 2,
        exactItem: false,
        specification: { categoryId: 8, attributes: {} },
      },
    ]);
    mocks.lockVariantsForShare.mockResolvedValueOnce([
      { variantId: 20, variantActive: true, productActive: true },
    ]);
    mocks.findVariantCandidatesForCategory.mockResolvedValueOnce([
      { variantId: 20, categoryId: 8, attributes: {}, baseUnitQuantity: 12 },
    ]);
    mocks.getVariantDisplayDetails.mockResolvedValueOnce([
      { ...displayDetail, variantId: 2, baseUnitQuantity: 1 },
      { ...displayDetail, variantId: 20, sku: 'PEN-BOX12', baseUnitQuantity: 12 },
    ]);

    await expect(
      calculateListQuote(
        { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 20, quantity: 1 }] },
        tx,
      ),
    ).rejects.toMatchObject({ listItemIds: [10] });
    expect(mocks.getVariantDisplayDetails).toHaveBeenCalledWith([2, 20], tx);
  });
});
