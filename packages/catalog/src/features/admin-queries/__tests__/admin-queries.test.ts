import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogExecutor } from '../../../helpers/database';

const queryMocks = vi.hoisted(() => ({
  getAllBrands: vi.fn(),
  getBrandById: vi.fn(),
  getBrandBySlug: vi.fn(),
  countProductsByBrandId: vi.fn(),
  getAdminProductsListRaw: vi.fn(),
  getAdminProductForEditRaw: vi.fn(),
  getProductCountRaw: vi.fn(),
  getCategoryCountRaw: vi.fn(),
  getBrandCountRaw: vi.fn(),
  getCatalogHealthRaw: vi.fn(),
  getCategoryDistributionRaw: vi.fn(),
}));

vi.mock('../../catalog-queries', () => queryMocks);

import {
  checkBrandSlugAvailable,
  checkCategorySlugAvailable,
  checkCollectionSlugAvailable,
  checkProductSkuAvailable,
  checkProductSlugAvailable,
  checkTagSlugAvailable,
  getAdminBrandById,
  getAdminBrands,
  getAdminCatalogCounts,
  getAdminCategories,
  getAdminCategoryById,
  getAdminCategoryTree,
  getAdminCollectionById,
  getAdminCollections,
  getAdminProductForEdit,
  getAdminProductsList,
  getAdminTagById,
  getAdminTags,
  getAdminTagsGrouped,
  getBrandProductCount,
  getCatalogHealthStats,
  getCategoryProductCount,
  getCategoryProductDistribution,
  getTagProductCount,
  listDistinctTagGroups,
} from '../index';

function makeReadExecutor(rowsQueue: unknown[][]) {
  let idx = 0;
  const next = () => rowsQueue[idx++] ?? [];

  const select = vi.fn(() => ({
    from: vi.fn(() => {
      const rows = next();
      const chain = Promise.resolve(rows) as Promise<unknown[]> & {
        where: () => typeof chain;
        orderBy: () => typeof chain;
        limit: () => Promise<unknown[]>;
        groupBy: () => typeof chain;
        innerJoin: () => typeof chain;
      };
      chain.where = vi.fn(() => chain);
      chain.orderBy = vi.fn(() => chain);
      chain.limit = vi.fn(() => Promise.resolve(rows));
      chain.groupBy = vi.fn(() => chain);
      chain.innerJoin = vi.fn(() => chain);
      return chain;
    }),
  }));

  return { select, selectDistinct: select } as unknown as CatalogExecutor;
}

const now = new Date('2027-01-01T00:00:00.000Z');

describe('admin-queries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('maps brands, product lists, and product edit payloads', async () => {
    const brandRow = {
      id: 1,
      slug: 'bic',
      localizedName: { en: 'BIC', ar: 'بيك' },
      localizedDescription: { en: 'Pens', ar: 'أقلام' },
      logoUrl: null,
      isActive: true,
      productCount: 4,
      createdAt: now,
      updatedAt: now,
    };
    queryMocks.getAllBrands.mockResolvedValue([brandRow, { ...brandRow, id: 2, isActive: false }]);
    queryMocks.getBrandById.mockResolvedValueOnce(brandRow).mockResolvedValueOnce(null);
    queryMocks.getBrandBySlug.mockResolvedValue(brandRow);
    queryMocks.countProductsByBrandId.mockResolvedValueOnce(4);

    const exec = makeReadExecutor([]);
    expect((await getAdminBrands(false, 'en', exec)).length).toBe(2);
    expect((await getAdminBrands(true, 'ar', exec)).length).toBe(1);
    expect((await getAdminBrandById(1, 'en', exec))?.slug).toBe('bic');
    expect(await getAdminBrandById(99, 'en', exec)).toBeNull();
    expect(await checkBrandSlugAvailable('bic', 1, exec)).toBe(true);
    expect(await checkBrandSlugAvailable('bic', 2, exec)).toBe(false);
    expect(await getBrandProductCount(1, exec)).toBe(4);

    queryMocks.getAdminProductsListRaw.mockResolvedValueOnce({
      rows: [
        {
          id: 10,
          defaultVariantSku: 'PEN-1',
          localizedName: { en: 'Pen', ar: 'قلم' },
          categoryId: 1,
          categoryName: 'Pens',
          brandId: 1,
          brandName: 'BIC',
          isActive: true,
          variantCount: 1,
          defaultVariantPrice: 12,
          totalStock: 5,
          hasImages: true,
          updatedAt: now,
          thumbnailUrl: null,
        },
        {
          id: 11,
          defaultVariantSku: null,
          localizedName: { en: 'NoCat', ar: 'بلا' },
          categoryId: null,
          categoryName: null,
          brandId: null,
          brandName: null,
          isActive: true,
          variantCount: 1,
          defaultVariantPrice: 0,
          totalStock: 0,
          hasImages: false,
          updatedAt: now,
          thumbnailUrl: null,
        },
        {
          id: 12,
          defaultVariantSku: 'D',
          localizedName: { en: 'Draft', ar: 'مسودة' },
          categoryId: 1,
          categoryName: 'Pens',
          brandId: null,
          brandName: null,
          isActive: false,
          variantCount: 1,
          defaultVariantPrice: 10,
          totalStock: 0,
          hasImages: true,
          updatedAt: now,
          thumbnailUrl: null,
        },
        {
          id: 13,
          defaultVariantSku: 'NI',
          localizedName: { en: 'NoImg', ar: 'بلا صورة' },
          categoryId: 1,
          categoryName: 'Pens',
          brandId: null,
          brandName: null,
          isActive: true,
          variantCount: 1,
          defaultVariantPrice: 10,
          totalStock: 0,
          hasImages: false,
          updatedAt: now,
          thumbnailUrl: null,
        },
        {
          id: 14,
          defaultVariantSku: 'NP',
          localizedName: { en: 'NoPrice', ar: 'بلا سعر' },
          categoryId: 1,
          categoryName: 'Pens',
          brandId: null,
          brandName: null,
          isActive: true,
          variantCount: 1,
          defaultVariantPrice: 0,
          totalStock: 0,
          hasImages: true,
          updatedAt: now,
          thumbnailUrl: null,
        },
      ],
      total: 5,
    });
    const list = await getAdminProductsList({ page: 1, pageSize: 10 }, exec, undefined);
    expect(list.products.map((p) => p.completeness)).toEqual([
      'complete',
      'no-category',
      'draft',
      'no-images',
      'no-price',
    ]);

    queryMocks.getAdminProductForEditRaw.mockResolvedValueOnce(null);
    expect(await getAdminProductForEdit(999, exec)).toBeNull();

    queryMocks.getAdminProductForEditRaw.mockResolvedValueOnce({
      id: 10,
      slug: 'pen',
      taxCategory: 'standard',
      localizedName: { en: 'Pen', ar: 'قلم' },
      localizedDescription: { en: 'D', ar: 'و' },
      localizedLongDescription: {},
      categoryId: 1,
      brandId: 1,
      isActive: true,
      firstActivatedAt: now,
      variants: [
        {
          id: 100,
          productId: 10,
          sku: 'PEN-1',
          variantKey: 'default',
          localizedLabel: { en: 'Default', ar: 'افتراضي' },
          sortOrder: 0,
          isDefault: true,
          isActive: true,
          baseVariantId: null,
          baseUnitQuantity: 1,
          basePrice: '12.00',
          strikePrice: null,
          costPrice: null,
          weightGrams: null,
          barcode: null,
          firstActivatedAt: now,
          images: [],
          attributes: [],
        },
      ],
      tags: [],
      createdAt: now,
      updatedAt: now,
    });
    const edit = await getAdminProductForEdit(10, exec);
    expect(edit?.variants[0]?.basePrice).toBe(12);
  });

  it('reads categories, collections, tags, availability checks, and counts', async () => {
    const cat1 = {
      id: 1,
      slug: 'root',
      parentId: null,
      path: '/1/',
      depth: 0,
      icon: null,
      sortOrder: 0,
      isActive: true,
      localizedName: { en: 'Root', ar: 'جذر' },
      localizedDescription: {},
      createdAt: now,
      updatedAt: now,
    };
    const cat2 = { ...cat1, id: 2, slug: 'child', parentId: 1, path: '/1/2/', depth: 1 };

    const treeExec = makeReadExecutor([[cat1, cat2], [{ categoryId: 2, total: 3 }]]);
    const tree = await getAdminCategoryTree(treeExec);
    expect(tree[0]?.children?.[0]?.productCount).toBe(3);

    expect(await getAdminCategories(makeReadExecutor([[cat1]]))).toEqual([cat1]);
    expect(await getAdminCategoryById(1, makeReadExecutor([[cat1]]))).toEqual(cat1);
    expect(await checkCategorySlugAvailable('root', 1, makeReadExecutor([[]]))).toBe(true);
    expect(await getCategoryProductCount(1, makeReadExecutor([[{ value: 5 }]]))).toBe(5);

    const col = {
      id: 1,
      slug: 'bts',
      localizedTitle: { en: 'BTS', ar: 'مدرسة' },
      localizedSubtitle: null,
      heroImageUrl: null,
      sortOrder: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    const tag = {
      id: 5,
      group: 'audience',
      key: 'kids',
      slug: 'kids',
      icon: null,
      color: null,
      isActive: true,
      scope: 'product',
      createdAt: now,
      updatedAt: now,
    };
    expect(await getAdminCollections(true, makeReadExecutor([[col]]))).toEqual([col]);
    expect(await getAdminCollections(false, makeReadExecutor([[col]]))).toEqual([col]);
    expect(await getAdminCollectionById(1, makeReadExecutor([[col], [{ tag }]]))).toEqual({
      ...col,
      tags: [tag],
    });
    expect(await getAdminCollectionById(99, makeReadExecutor([[]]))).toBeNull();
    expect(
      await checkCollectionSlugAvailable('bts', undefined, makeReadExecutor([[{ id: 1 }]])),
    ).toBe(false);

    expect(await getAdminTags(makeReadExecutor([[tag]]))).toEqual([tag]);
    expect(await getAdminTagsGrouped(makeReadExecutor([[tag]]))).toEqual({ audience: [tag] });
    expect(await getAdminTagById(5, makeReadExecutor([[tag]]))).toEqual(tag);
    expect(await listDistinctTagGroups(makeReadExecutor([[{ group: 'audience' }]]))).toEqual([
      'audience',
    ]);
    expect(await checkTagSlugAvailable('kids', 5, makeReadExecutor([[{ id: 5 }]]))).toBe(false);
    expect(await checkTagSlugAvailable('kids', undefined, makeReadExecutor([[]]))).toBe(true);
    expect(await checkProductSlugAvailable('pen', 10, makeReadExecutor([[{ id: 10 }]]))).toBe(
      false,
    );
    expect(await checkProductSlugAvailable('pen', undefined, makeReadExecutor([[]]))).toBe(true);
    expect(await checkProductSkuAvailable('PEN-1', 10, makeReadExecutor([[{ id: 100 }]]))).toBe(
      false,
    );
    expect(await checkProductSkuAvailable('PEN-1', undefined, makeReadExecutor([[]]))).toBe(true);
    expect(await checkCollectionSlugAvailable('bts', 1, makeReadExecutor([[{ id: 1 }]]))).toBe(
      false,
    );
    expect(await checkCategorySlugAvailable('root', undefined, makeReadExecutor([[]]))).toBe(true);
    expect(await getTagProductCount(5, makeReadExecutor([[{ value: 2 }]]))).toBe(2);
    expect(await getAdminCategoryById(99, makeReadExecutor([[]]))).toBeNull();
    expect(await getAdminTagById(99, makeReadExecutor([[]]))).toBeNull();
    expect(
      await getAdminTagsGrouped(makeReadExecutor([[tag, { ...tag, id: 6, key: 'teens' }]])),
    ).toEqual({
      audience: [tag, { ...tag, id: 6, key: 'teens' }],
    });

    queryMocks.getProductCountRaw.mockResolvedValueOnce(10);
    queryMocks.getCategoryCountRaw.mockResolvedValueOnce(4);
    queryMocks.getBrandCountRaw.mockResolvedValueOnce(2);
    queryMocks.getCatalogHealthRaw.mockResolvedValueOnce({ activeProducts: 8 });
    queryMocks.getCategoryDistributionRaw.mockResolvedValueOnce([]);

    expect(await getAdminCatalogCounts(makeReadExecutor([]))).toEqual({
      totalProducts: 10,
      totalCategories: 4,
      totalBrands: 2,
    });
    expect(await getCatalogHealthStats(makeReadExecutor([]))).toEqual({ activeProducts: 8 });
    expect(await getCategoryProductDistribution(6, makeReadExecutor([]))).toEqual([]);
  });
});
