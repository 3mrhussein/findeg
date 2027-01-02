import { describe, expect, it, vi } from 'vitest';
import {
  checkSlugAvailable,
  countProducts,
  create,
  getAll,
  getAllWithBrandAndCategory,
  getByBrand,
  getByCategory,
  getById,
  getByIds,
  getByIdsWithBrandAndCategory,
  getByIdWithBrand,
  getByIdWithBrandAndCategory,
  getBySlug,
  getFeatured,
  getFilterableAttributesForCategory,
  getFiltered,
  getLowStockProducts,
  getPriceBounds,
  getProductAttributes,
  getProductAttributesByProductIds,
  getProductsByTag,
  getProductsByTagIds,
  getProductTags,
  getProductTagsByProductIds,
  getVariantsByIds,
  getVariantsByProductIds,
  isVariantInStockForBase,
  listActiveVariantPackRefs,
  resolveInStockProductIdsForMap,
  resolveInStockVariantIdsForMap,
  search,
  update,
} from '../index';
import type { CatalogExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of [
    'from',
    'innerJoin',
    'leftJoin',
    'where',
    'orderBy',
    'limit',
    'offset',
    'values',
    'set',
    'returning',
    'as',
  ]) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('catalog product queries', () => {
  it('supports single, list, batch, tag, attribute, relationship, and write queries', async () => {
    const product = { id: 1, slug: 'pen', isActive: true };
    const variant = { id: 10, productId: 1, sku: 'PEN-1' };
    const tag = { id: 5, key: 'featured' };
    const exec = {
      selectDistinctOn: vi
        .fn()
        .mockReturnValue(chain({ productId: 'dv.productId', basePrice: 'dv.basePrice' })),
      selectDistinct: vi.fn().mockReturnValueOnce(chain([{ product }])),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([product])) // getById
        .mockReturnValueOnce(chain([product])) // getBySlug
        .mockReturnValueOnce(chain([product])) // getAll
        .mockReturnValueOnce(chain([product])) // getFeatured
        .mockReturnValueOnce(chain([product])) // search
        .mockReturnValueOnce(chain([product])) // getByCategory
        .mockReturnValueOnce(chain([product])) // getByBrand
        .mockReturnValueOnce(chain([{ count: 0 }])) // getFiltered empty
        .mockReturnValueOnce(chain([{ count: 1 }])) // getFiltered count
        .mockReturnValueOnce(chain([{ product }])) // getFiltered rows
        .mockReturnValueOnce(chain([product])) // getByIds
        .mockReturnValueOnce(chain([{ value: 3 }])) // countProducts
        .mockReturnValueOnce(chain([{ minPrice: '10.2', maxPrice: '50.1' }])) // getPriceBounds
        .mockReturnValueOnce(chain([product])) // getLowStockProducts
        .mockReturnValueOnce(chain([])) // checkSlugAvailable
        .mockReturnValueOnce(chain([variant])) // getVariantsByProductIds
        .mockReturnValueOnce(chain([variant])) // getVariantsByIds
        .mockReturnValueOnce(chain([{ tag }])) // getProductTags
        .mockReturnValueOnce(chain([{ productId: 1, tag }])) // getProductTagsByProductIds
        .mockReturnValueOnce(chain([{ product }])) // getProductsByTag
        .mockReturnValueOnce(chain([{ attributeId: 2, key: 'color', valueText: 'red' }])) // getProductAttributes
        .mockReturnValueOnce(
          chain([{ productId: 1, attributeId: 2, key: 'color', valueText: 'red' }]),
        ) // getProductAttributesByProductIds
        .mockReturnValueOnce(chain([{ product, brand: null }])) // getByIdWithBrand
        .mockReturnValueOnce(chain([{ product, brand: null, category: null }])) // getByIdWithBrandAndCategory
        .mockReturnValueOnce(chain([{ product, brand: null, category: null }])) // getByIdsWithBrandAndCategory
        .mockReturnValueOnce(chain([{ product, brand: null, category: null }])), // getAllWithBrandAndCategory
      insert: vi.fn().mockReturnValueOnce(chain([product])),
      update: vi.fn().mockReturnValueOnce(chain([product])),
    } as unknown as CatalogExecutor;

    expect(await getById(1, exec)).toEqual(product);
    expect(
      await getById(99, {
        select: vi.fn().mockReturnValueOnce(chain([])),
      } as unknown as CatalogExecutor),
    ).toBeNull();
    expect(await getBySlug('pen', exec)).toEqual(product);
    expect(
      await getBySlug('none', {
        select: vi.fn().mockReturnValueOnce(chain([])),
      } as unknown as CatalogExecutor),
    ).toBeNull();
    expect(await getAll(exec)).toEqual([product]);
    expect(await getFeatured(5, exec)).toEqual([product]);
    expect(await search('pen', 'en', exec)).toEqual([product]);
    expect(await getByCategory(1, exec)).toEqual([product]);
    expect(await getByBrand(1, exec)).toEqual([product]);
    expect(await getFiltered({ isActive: true, sort: 'price_asc' }, exec)).toEqual({
      products: [],
      total: 0,
    });
    expect(
      await getFiltered(
        {
          categoryId: 1,
          brandId: 2,
          brandIds: [2],
          minPrice: 5,
          maxPrice: 20,
          sort: 'newest',
        },
        exec,
      ),
    ).toEqual({ products: [product], total: 1 });
    for (const sort of ['price_asc', 'price_desc', 'newest'] as const) {
      await getFiltered({ sort }, {
        selectDistinctOn: vi.fn().mockReturnValue(chain({})),
        select: vi
          .fn()
          .mockReturnValueOnce(chain([{ count: 1 }]))
          .mockReturnValueOnce(chain([{ product }])),
      } as unknown as CatalogExecutor);
    }
    expect(await getByIds([], exec)).toEqual([]);
    expect(await getByIds([1], exec)).toEqual([product]);
    expect(await countProducts({ isActive: true, categoryId: 1, brandId: 2 }, exec)).toBe(3);
    expect(
      await countProducts(undefined, {
        select: vi.fn().mockReturnValueOnce(chain([])),
      } as unknown as CatalogExecutor),
    ).toBe(0);
    expect(await getPriceBounds(1, exec)).toEqual({ minPrice: 10, maxPrice: 51 });
    expect(
      await getPriceBounds(undefined, {
        select: vi.fn().mockReturnValueOnce(chain([])),
      } as unknown as CatalogExecutor),
    ).toEqual({ minPrice: 0, maxPrice: 1000 });
    expect(await getProductsByTagIds([], exec)).toEqual([]);
    expect(await getProductsByTagIds([5], exec)).toEqual([product]);
    expect(await getLowStockProducts(undefined, exec)).toEqual([product]);
    expect(await checkSlugAvailable('pen', 2, exec)).toBe(true);
    expect(
      await checkSlugAvailable('pen', undefined, {
        select: vi.fn().mockReturnValueOnce(chain([])),
      } as unknown as CatalogExecutor),
    ).toBe(true);
    expect(await getVariantsByProductIds([], exec)).toEqual({});
    expect(await getVariantsByProductIds([1], exec)).toEqual({ 1: [variant] });
    expect(await getVariantsByIds([], exec)).toEqual([]);
    expect(await getVariantsByIds([10], exec)).toEqual([variant]);
    expect(await getProductTags(1, exec)).toEqual([tag]);
    expect(await getProductTagsByProductIds([], exec)).toEqual({});
    expect(await getProductTagsByProductIds([1], exec)).toEqual({ 1: [tag] });
    expect(await getProductsByTag(5, exec)).toEqual([product]);
    expect(await getProductAttributes(1, exec)).toEqual([
      { attributeId: 2, key: 'color', valueText: 'red' },
    ]);
    expect(await getProductAttributesByProductIds([], exec)).toEqual({});
    expect(await getProductAttributesByProductIds([1], exec)).toEqual({
      1: [{ attributeId: 2, key: 'color', valueText: 'red' }],
    });
    expect(await getByIdWithBrand(1, exec)).toEqual({ product, brand: null });
    expect(await getByIdWithBrandAndCategory(1, exec)).toEqual({
      product,
      brand: null,
      category: null,
    });
    expect(await getByIdsWithBrandAndCategory([], exec)).toEqual([]);
    expect(await getByIdsWithBrandAndCategory([1], exec)).toEqual([
      { product, brand: null, category: null },
    ]);
    expect(await getAllWithBrandAndCategory(exec)).toEqual([
      { product, brand: null, category: null },
    ]);
    expect(
      await create(
        {
          localizedName: { en: 'Pen', ar: '' },
          localizedDescription: { en: '', ar: '' },
          localizedLongDescription: { en: '', ar: '' },
        },
        exec,
      ),
    ).toEqual(product);
    expect(await update(1, { isActive: false }, exec)).toEqual(product);
  });

  it('covers pack-aware availability helpers and attribute filter branches', async () => {
    const refs = [
      { id: 10, productId: 1, baseVariantId: null, baseUnitQuantity: 1 },
      { id: 11, productId: 2, baseVariantId: 10, baseUnitQuantity: 12 },
      { id: 12, productId: 3, baseVariantId: 10, baseUnitQuantity: 5 },
      { id: 13, productId: 4, baseVariantId: 99, baseUnitQuantity: 1 },
    ];

    expect(isVariantInStockForBase(refs[0], { '10': 10 })).toBe(true);
    expect(isVariantInStockForBase(refs[1], { '10': 10 })).toBe(false);
    expect(isVariantInStockForBase(refs[2], { '10': 10 })).toBe(true);
    expect(isVariantInStockForBase(refs[3], { '10': 10 })).toBe(false);
    expect(resolveInStockVariantIdsForMap(refs, new Map([[10, 10]]))).toEqual([10, 12]);
    expect(resolveInStockProductIdsForMap(refs, { '10': 10 })).toEqual([1, 3]);

    const emptyExec = {
      select: vi.fn(() => chain([])),
      selectDistinctOn: vi.fn(() => chain([])),
    } as unknown as CatalogExecutor;

    expect(await getFiltered({ isActive: true, inStockOnly: true }, emptyExec)).toEqual({
      products: [],
      total: 0,
    });

    expect(
      await getFiltered(
        {
          isActive: true,
          inStockOnly: true,
          availableBaseByVariantId: new Map([[10, 10]]),
        },
        emptyExec,
      ),
    ).toEqual({ products: [], total: 0 });

    const attrExec = {
      select: vi.fn(() => chain([{ count: 0 }])),
      selectDistinctOn: vi.fn(() => chain([])),
    } as unknown as CatalogExecutor;
    expect(
      await getFiltered(
        {
          isActive: true,
          attributeFilters: [
            { attributeKey: 'size', operator: 'in', value: [] },
            { attributeKey: 'color', operator: 'eq', value: 'blue' },
          ],
        },
        attrExec,
      ),
    ).toEqual({ products: [], total: 0 });

    expect(await listActiveVariantPackRefs(emptyExec)).toEqual([]);
    expect(await getFilterableAttributesForCategory(99, emptyExec)).toEqual([]);

    const enumCatExec = {
      select: vi
        .fn()
        .mockImplementationOnce(() => chain([{ id: 5, path: '/1/' }]))
        .mockImplementationOnce(() =>
          chain([
            {
              id: 10,
              key: 'color',
              dataType: 'enum',
              unit: null,
              localizedLabel: { en: 'Color', ar: 'اللون' },
              sortOrder: 0,
            },
            {
              id: 10,
              key: 'color',
              dataType: 'enum',
              unit: null,
              localizedLabel: { en: 'Color', ar: 'اللون' },
              sortOrder: 0,
            },
          ]),
        )
        .mockImplementationOnce(() =>
          chain([
            {
              id: 1,
              attributeId: 10,
              key: 'red',
              localizedLabel: { en: 'Red', ar: 'أحمر' },
              sortOrder: 0,
            },
            {
              id: 2,
              attributeId: 10,
              key: 'blue',
              localizedLabel: { en: 'Blue', ar: 'أزرق' },
              sortOrder: 1,
            },
          ]),
        ),
    } as unknown as CatalogExecutor;
    const attrs = await getFilterableAttributesForCategory(5, enumCatExec);
    expect(attrs).toHaveLength(1);
    expect(attrs[0]?.options).toHaveLength(2);
  });
});
