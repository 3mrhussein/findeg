import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolSupplyListReader } from '../index';
import type {
  SchoolListInventoryPort,
  SchoolListPartnersPort,
  SchoolListPricingPort,
} from '../../../types';

const queryMocks = vi.hoisted(() => ({
  getSupplyListByPublicCode: vi.fn(),
  getPartnerSchoolProfile: vi.fn(),
  getSupplyListItems: vi.fn(),
  getSupplyList: vi.fn(),
}));

const catalogMocks = vi.hoisted(() => ({
  findVariantCandidatesForCategory:
    vi.fn<
      (filter: { categoryId?: number; variantIds?: number[] }, tx: unknown) => Promise<unknown>
    >(),
  getVariantDisplayDetails: vi.fn(),
}));

vi.mock('../../school-list-queries', () => queryMocks);
vi.mock('@findeg/catalog', () => catalogMocks);

const partnerMocks = {
  getByIds: vi.fn<SchoolListPartnersPort['getByIds']>(),
  getByCode: vi.fn<SchoolListPartnersPort['getByCode']>(),
  lockForUpdate: vi.fn<SchoolListPartnersPort['lockForUpdate']>(),
};
const inventoryMocks = {
  getAvailableQuantitiesByVariantIds:
    vi.fn<SchoolListInventoryPort['getAvailableQuantitiesByVariantIds']>(),
  getStockFactsByVariantIds: vi.fn<SchoolListInventoryPort['getStockFactsByVariantIds']>(),
};
const pricingMocks = {
  getListOffer: vi.fn<SchoolListPricingPort['getListOffer']>(),
  upsertListOffer: vi.fn<SchoolListPricingPort['upsertListOffer']>(),
  deleteListOffer: vi.fn<SchoolListPricingPort['deleteListOffer']>(),
};
const partnersPort: SchoolListPartnersPort = partnerMocks;
const inventoryPort: SchoolListInventoryPort = inventoryMocks;
const pricingPort: SchoolListPricingPort = pricingMocks;

const CODE = '0123456789abcdef0123456789abcdef';
const transaction = vi.fn((run: (tx: unknown) => unknown) => run({}));
const db = { transaction } as never;
const reader = () =>
  new SchoolSupplyListReader(() => Promise.resolve(db), partnersPort, inventoryPort, pricingPort);

const baseList = (overrides: Record<string, unknown> = {}) => ({
  id: 7,
  businessPartnerId: 3,
  status: 'published',
  grade: 'Grade 5',
  academicYear: '2026-2027',
  localizedTitle: { en: 'Grade 5' },
  localizedDescription: null,
  heroImageUrl: null,
  replacedById: null,
  ...overrides,
});

const specItem = {
  id: 11,
  variantId: 5,
  exactItem: false,
  specification: { categoryId: 2, attributes: {} },
  required: true,
  quantity: 2,
  localizedLabel: { en: 'Notebook' },
  localizedNote: null,
};

const details = (variantId: number, productName = { en: 'Notebook' }) => ({
  variantId,
  productId: 100,
  sku: `SKU-${String(variantId)}`,
  productName,
  variantLabel: { en: 'Blue' },
  brandName: null,
  price: '50.00',
});

beforeEach(() => {
  vi.clearAllMocks();
  partnerMocks.getByIds.mockResolvedValue([
    { id: 3, code: 'NILE', nameEn: 'Nile School', nameAr: 'مدرسة النيل', status: 'active' },
  ]);
  queryMocks.getPartnerSchoolProfile.mockResolvedValue({
    businessPartnerId: 3,
    governorate: 'Cairo',
    area: null,
    schoolType: null,
    academicSystem: null,
    logoUrl: null,
  });
  queryMocks.getSupplyListItems.mockResolvedValue([specItem]);
  catalogMocks.findVariantCandidatesForCategory.mockImplementation((filter) =>
    Promise.resolve(
      filter.categoryId !== undefined
        ? [
            { variantId: 5, categoryId: 2, attributes: { color: 'blue' } },
            { variantId: 6, categoryId: 2, attributes: { color: 'red' } },
          ]
        : [{ variantId: 5, categoryId: 2, attributes: { color: 'blue' } }],
    ),
  );
  catalogMocks.getVariantDisplayDetails.mockImplementation((ids: number[]) =>
    Promise.resolve(ids.map((id) => details(id))),
  );
  inventoryMocks.getAvailableQuantitiesByVariantIds.mockResolvedValue(new Map([[5, 4]]));
  pricingMocks.getListOffer.mockResolvedValue(undefined);
});

describe('SchoolSupplyListReader', () => {
  it('answers not-found for a malformed public code without reading', async () => {
    expect(await reader().getByPublicCode('nope')).toEqual({ success: false, error: 'not-found' });
    expect(transaction).not.toHaveBeenCalled();
  });

  it('answers not-found when no list has the code or partner is missing', async () => {
    queryMocks.getSupplyListByPublicCode.mockResolvedValueOnce(undefined);
    expect(await reader().getByPublicCode(CODE)).toEqual({ success: false, error: 'not-found' });

    queryMocks.getSupplyListByPublicCode.mockResolvedValueOnce(baseList());
    partnerMocks.getByIds.mockResolvedValueOnce([]);
    expect(await reader().getByPublicCode(CODE)).toEqual({ success: false, error: 'not-found' });
  });

  it('returns a published list with its eligible substitutes and stock flags', async () => {
    queryMocks.getSupplyListByPublicCode.mockResolvedValue(baseList());
    const result = await reader().getByPublicCode(CODE);
    expect(result).toMatchObject({
      success: true,
      data: {
        publicCode: CODE,
        status: 'published',
        offer: null,
        items: [
          {
            id: 11,
            defaultVariant: { variantId: 5, sku: 'SKU-5', price: '50.00', inStock: true },
            eligibleVariants: [
              expect.objectContaining({ variantId: 5, differingAttributes: {} }),
              expect.objectContaining({
                variantId: 6,
                inStock: false,
                differingAttributes: { color: 'red' },
              }),
            ],
          },
        ],
      },
    });
  });

  it('reports archived lists, replacement code, and an active List Offer', async () => {
    queryMocks.getSupplyListByPublicCode.mockResolvedValue(
      baseList({ status: 'archived', replacedById: 99 }),
    );
    queryMocks.getSupplyList.mockResolvedValue({ publicCode: CODE });
    queryMocks.getSupplyListItems.mockResolvedValue([]);
    pricingMocks.getListOffer.mockResolvedValue({
      listId: 7,
      basisPoints: 500,
      startsAt: new Date('2020-01-01T00:00:00Z'),
      endsAt: null,
      updatedAt: new Date('2020-01-01T00:00:00Z'),
    });
    const result = await reader().getByPublicCode(CODE);
    expect(result).toMatchObject({
      success: true,
      data: {
        status: 'archived',
        replacementPublicCode: CODE,
        offer: { basisPoints: 500, startsAt: '2020-01-01T00:00:00.000Z', endsAt: null },
      },
    });
  });

  it('drops items whose default variant was deleted and uses exact items as-is', async () => {
    queryMocks.getSupplyListByPublicCode.mockResolvedValue(baseList());
    queryMocks.getSupplyListItems.mockResolvedValue([
      { ...specItem, id: 12, variantId: null },
      { ...specItem, id: 13, exactItem: true, specification: null },
    ]);
    const result = await reader().getByPublicCode(CODE);
    expect(result.success && result.data.items.map((item) => item.id)).toEqual([13]);
  });

  it('fails loudly when a visible variant has no display details', async () => {
    queryMocks.getSupplyListByPublicCode.mockResolvedValue(baseList());
    catalogMocks.getVariantDisplayDetails.mockResolvedValue([]);
    await expect(reader().getByPublicCode(CODE)).rejects.toThrow('missing from the list read');
  });
});
