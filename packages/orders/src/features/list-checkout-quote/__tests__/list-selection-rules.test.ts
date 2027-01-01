import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderTransaction } from '../../../helpers/database';
import { SelectionInvalidError } from '../../checkout-errors/index';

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
const list = {
  id: 1,
  status: 'published',
  publicCode: PUBLIC_CODE,
  publishedAt: new Date('2026-09-01T00:00:00Z'),
  businessPartnerId: 3,
};
const displayDetail = {
  variantId: 2,
  productId: 4,
  sku: 'PEN-BLUE',
  variantLabel: { en: 'Blue' },
  productName: { en: 'Pen' },
  brandName: null,
  price: '0.10',
};

describe('list selection eligibility rules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSupplyListByPublicCode.mockResolvedValue(list);
    mocks.lockVariantsForShare.mockResolvedValue([
      { variantId: 2, variantActive: true, productActive: true },
    ]);
    mocks.findVariantCandidatesForCategory.mockResolvedValue([
      { variantId: 2, categoryId: 8, attributes: { color: 'blue' } },
    ]);
    mocks.getVariantDisplayDetails.mockResolvedValue([displayDetail]);
    mocks.getListOffer.mockResolvedValue(undefined);
  });

  it('accepts a specified item whose category and attributes the variant satisfies', async () => {
    mocks.getSupplyListItems.mockResolvedValueOnce([
      {
        id: 10,
        listId: 1,
        variantId: 2,
        exactItem: false,
        specification: { categoryId: 8, attributes: { color: 'blue' } },
      },
    ]);
    const calculation = await calculateListQuote(
      { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 2, quantity: 1 }] },
      tx,
    );
    expect(calculation.quote.lines).toHaveLength(1);
  });

  it('rejects a specified item whose attributes the variant does not satisfy', async () => {
    mocks.getSupplyListItems.mockResolvedValueOnce([
      {
        id: 10,
        listId: 1,
        variantId: 2,
        exactItem: false,
        specification: { categoryId: 8, attributes: { color: 'red' } },
      },
    ]);
    await expect(
      calculateListQuote(
        { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 2, quantity: 1 }] },
        tx,
      ),
    ).rejects.toBeInstanceOf(SelectionInvalidError);
  });

  it('rejects an item that has no default variant to substitute', async () => {
    mocks.getSupplyListItems.mockResolvedValueOnce([
      { id: 10, listId: 1, variantId: null, exactItem: true, specification: null },
    ]);
    await expect(
      calculateListQuote(
        { publicCode: PUBLIC_CODE, lines: [{ listItemId: 10, variantId: 2, quantity: 1 }] },
        tx,
      ),
    ).rejects.toMatchObject({ listItemIds: [10] });
  });
});
