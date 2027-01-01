import { describe, expect, it, vi } from 'vitest';
import type { CatalogExecutor } from '../../../helpers/database';
import { createPostgresSearchPort, searchCatalogProducts, suggestCatalogTerms } from '../index';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const method of [
    'from',
    'innerJoin',
    'leftJoin',
    'where',
    'groupBy',
    'having',
    'orderBy',
    'limit',
    'offset',
  ]) {
    obj[method] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return obj;
}

describe('Postgres SearchPort (unit)', () => {
  it('short-circuits blank queries and empty in-stock sets without querying the database', async () => {
    const exec = { select: vi.fn() } as unknown as CatalogExecutor;

    expect(await searchCatalogProducts({ query: '   ' }, { executor: exec })).toEqual({
      hits: [],
      total: 0,
    });
    expect(
      await searchCatalogProducts(
        { query: 'pen', inStockOnly: true, inStockVariantIds: [] },
        { executor: exec },
      ),
    ).toEqual({ hits: [], total: 0 });

    const port = createPostgresSearchPort({
      executor: exec,
      getInStockVariantIds: () => Promise.resolve([]),
    });
    expect(await port.search({ query: 'pen', inStockOnly: true })).toEqual({ hits: [], total: 0 });
    expect(await port.suggest({ query: '  ', locale: 'en' })).toEqual({
      products: [],
      categories: [],
    });
    expect(exec.select).not.toHaveBeenCalled();
  });

  it('returns ranked hits and total count with category, brand, price, and in-stock filters', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([{ path: '/1/' }])) // category path lookup
        .mockReturnValueOnce(chain({})) // exactSku exists
        .mockReturnValueOnce(chain({})) // minPrice exists
        .mockReturnValueOnce(chain({})) // maxPrice exists
        .mockReturnValueOnce(chain({})) // inStock exists
        .mockReturnValueOnce(chain([{ total: 2 }])) // total count
        .mockReturnValueOnce(
          chain([
            { productId: 5, rank: 1 },
            { productId: 9, rank: 3 },
          ]),
        )
        .mockReturnValueOnce(chain([])), // missing category
    } as unknown as CatalogExecutor;

    const result = await searchCatalogProducts(
      {
        query: 'PILOT قلم',
        categoryId: 1,
        brandId: 2,
        minPrice: 5,
        maxPrice: 50,
        inStockOnly: true,
        inStockVariantIds: [10],
        limit: 10,
        offset: 0,
      },
      { executor: exec },
    );

    expect(result).toEqual({
      hits: [
        { productId: 5, rank: 1 },
        { productId: 9, rank: 3 },
      ],
      total: 2,
    });

    expect(
      await searchCatalogProducts({ query: 'pen', categoryId: 999 }, { executor: exec }),
    ).toEqual({ hits: [], total: 0 });
  });

  it('handles price and newest sorts and suggests normalized products and categories', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({})) // exactSku exists for price_asc
        .mockReturnValueOnce(chain([{ total: 1 }]))
        .mockReturnValueOnce(chain([{ productId: 7, rank: 2 }]))
        .mockReturnValueOnce(chain({})) // exactSku exists for price_desc
        .mockReturnValueOnce(chain([{ total: 1 }]))
        .mockReturnValueOnce(chain([{ productId: 7, rank: 2 }]))
        .mockReturnValueOnce(chain({})) // exactSku exists for newest
        .mockReturnValueOnce(chain([{ total: 1 }]))
        .mockReturnValueOnce(chain([{ productId: 7, rank: 2 }])),
    } as unknown as CatalogExecutor;

    for (const sort of ['price_asc', 'price_desc', 'newest'] as const) {
      expect(await searchCatalogProducts({ query: 'pen', sort }, { executor: exec })).toEqual({
        hits: [{ productId: 7, rank: 2 }],
        total: 1,
      });
    }

    const suggestExec = {
      selectDistinctOn: vi.fn().mockReturnValueOnce(chain([{ productId: 1, variantId: 10 }])),
      select: vi
        .fn()
        .mockReturnValueOnce(
          chain([
            {
              id: 1,
              slug: 'pilot-pen',
              localizedName: { en: 'Pilot Pen', ar: 'قلم بايلوت' },
            },
          ]),
        )
        .mockReturnValueOnce(
          chain([
            {
              id: 2,
              slug: 'school-pens',
              localizedName: { en: 'School Pens', ar: 'قلم مدرسي' },
              sortOrder: 1,
            },
            {
              id: 4,
              slug: 'gel-pens',
              localizedName: { en: 'Gel Pens', ar: 'مستلزمات قلم' },
              sortOrder: 0,
            },
            {
              id: 3,
              slug: 'notebooks',
              localizedName: { en: 'Notebooks', ar: 'دفاتر' },
              sortOrder: 0,
            },
          ]),
        )
        .mockReturnValueOnce(chain([{ variantId: 10, url: '/pen.png' }])),
    } as unknown as CatalogExecutor;

    expect(await suggestCatalogTerms({ query: 'قلم', locale: 'ar' }, suggestExec)).toEqual({
      products: [{ id: 1, name: 'قلم بايلوت', slug: 'pilot-pen', imageUrl: '/pen.png' }],
      categories: [
        { id: 2, slug: 'school-pens', name: 'قلم مدرسي' },
        { id: 4, slug: 'gel-pens', name: 'مستلزمات قلم' },
      ],
    });

    // Edge cases: empty total, zero limit, and inStockOnly without getInStockVariantIds port
    const emptyExec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({})) // exactSku exists
        .mockReturnValueOnce(chain([{ total: 0 }]))
        .mockReturnValueOnce(chain({})) // exactSku exists
        .mockReturnValueOnce(chain([{ total: 3 }])),
    } as unknown as CatalogExecutor;
    expect(
      await searchCatalogProducts({ query: 'missing', inStockOnly: true }, { executor: emptyExec }),
    ).toEqual({ hits: [], total: 0 });
    expect(await searchCatalogProducts({ query: 'pen' }, { executor: emptyExec })).toEqual({
      hits: [],
      total: 0,
    });
    expect(
      await searchCatalogProducts({ query: 'pen', limit: 0 }, { executor: emptyExec }),
    ).toEqual({ hits: [], total: 3 });

    // Suggestion edge cases: empty products/categories, no variant image
    const suggestEmptyExec = {
      selectDistinctOn: vi.fn().mockReturnValueOnce(chain([])),
      select: vi.fn().mockReturnValueOnce(chain([])).mockReturnValueOnce(chain([])),
    } as unknown as CatalogExecutor;
    expect(await suggestCatalogTerms({ query: 'zzz', locale: 'en' }, suggestEmptyExec)).toEqual({
      products: [],
      categories: [],
    });

    const suggestNoImgExec = {
      selectDistinctOn: vi.fn().mockReturnValueOnce(chain([{ productId: 8, variantId: 80 }])),
      select: vi
        .fn()
        .mockReturnValueOnce(
          chain([{ id: 8, slug: 'item-8', localizedName: { en: 'Item 8', ar: 'Item 8' } }]),
        )
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([])),
    } as unknown as CatalogExecutor;
    expect(await suggestCatalogTerms({ query: 'item', locale: 'en' }, suggestNoImgExec)).toEqual({
      products: [{ id: 8, name: 'Item 8', slug: 'item-8', imageUrl: undefined }],
      categories: [],
    });

    // Port wrapper delegates search and suggest cleanly with non-empty inStockVariantIds
    const portExec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({})) // exactSku
        .mockReturnValueOnce(chain({})) // inStock
        .mockReturnValueOnce(chain([{ total: 4 }]))
        .mockReturnValueOnce(
          chain([
            { productId: 1, rank: 1 },
            { productId: 2, rank: 2 },
            { productId: 3, rank: 3 },
            { productId: 4, rank: 4 },
          ]),
        )
        .mockReturnValueOnce(chain([])) // suggest products
        .mockReturnValueOnce(chain([])), // suggest categories
    } as unknown as CatalogExecutor;
    const port = createPostgresSearchPort({
      executor: portExec,
      getInStockVariantIds: () => Promise.resolve([101]),
    });
    expect(await port.search({ query: 'pen', inStockOnly: true })).toEqual({
      hits: [
        { productId: 1, rank: 1 },
        { productId: 2, rank: 2 },
        { productId: 3, rank: 3 },
        { productId: 4, rank: 4 },
      ],
      total: 4,
    });
    expect(await port.suggest({ query: 'pen', locale: 'en' })).toEqual({
      products: [],
      categories: [],
    });
  });
});
