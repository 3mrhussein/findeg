import { describe, expect, it, vi } from 'vitest';
import { executeCatalogScoredSearchRaw, getCatalogSuggestionsRaw } from '../index';
import type { CatalogExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of [
    'from',
    'innerJoin',
    'leftJoin',
    'where',
    'groupBy',
    'having',
    'orderBy',
    'limit',
  ]) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('catalog search queries', () => {
  it('short-circuits empty terms and empty in-stock variant ids', async () => {
    const exec = { select: vi.fn() } as unknown as CatalogExecutor;
    expect(
      await executeCatalogScoredSearchRaw(
        { term: '', normalizedTerm: '', locale: 'en', params: {} },
        exec,
      ),
    ).toEqual([]);
    expect(
      await executeCatalogScoredSearchRaw(
        {
          term: 'pen',
          normalizedTerm: 'pen',
          locale: 'en',
          params: { inStockOnly: true, inStockVariantIds: [] },
        },
        exec,
      ),
    ).toEqual([]);
    expect(exec.select).not.toHaveBeenCalled();
  });

  it('runs scored search with category, brand, price, and in-stock filters', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([{ path: '/1/' }])) // category path
        .mockReturnValueOnce(chain({})) // minPrice exists
        .mockReturnValueOnce(chain({})) // maxPrice exists
        .mockReturnValueOnce(chain({})) // inStock exists
        .mockReturnValueOnce(chain([{ productId: 5, score: 0.9 }]))
        .mockReturnValueOnce(chain([])), // missing category
    } as unknown as CatalogExecutor;

    expect(
      await executeCatalogScoredSearchRaw(
        {
          term: 'pen',
          normalizedTerm: 'pen',
          locale: 'en',
          params: {
            categoryId: 1,
            brandId: 2,
            minPrice: 5,
            maxPrice: 20,
            inStockOnly: true,
            inStockVariantIds: [10],
          },
        },
        exec,
      ),
    ).toEqual([{ productId: 5, score: 0.9 }]);

    expect(
      await executeCatalogScoredSearchRaw(
        { term: 'pen', normalizedTerm: 'pen', locale: 'en', params: { categoryId: 999 } },
        exec,
      ),
    ).toEqual([]);
  });

  it('returns product and category suggestions with default variant thumbnail', async () => {
    const exec = {
      selectDistinctOn: vi.fn().mockReturnValueOnce(chain([{ productId: 1, variantId: 10 }])),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([{ id: 1, name: 'Pen' }]))
        .mockReturnValueOnce(chain([{ id: 2, slug: 'pens', name: 'Pens' }]))
        .mockReturnValueOnce(chain([{ variantId: 10, url: '/pen.png' }])),
    } as unknown as CatalogExecutor;

    expect(
      await getCatalogSuggestionsRaw({ query: 'pe', normalizedTerm: 'pe', locale: 'en' }, exec),
    ).toEqual({
      products: [{ id: 1, name: 'Pen', imageUrl: '/pen.png' }],
      categories: [{ id: 2, slug: 'pens', name: 'Pens' }],
    });

    const emptySuggestExec = {
      selectDistinctOn: vi.fn().mockReturnValueOnce(chain([])),
      select: vi.fn().mockReturnValueOnce(chain([])).mockReturnValueOnce(chain([])),
    } as unknown as CatalogExecutor;
    expect(
      await getCatalogSuggestionsRaw(
        { query: 'zz', normalizedTerm: 'zz', locale: 'en' },
        emptySuggestExec,
      ),
    ).toEqual({ products: [], categories: [] });

    const noImageExec = {
      selectDistinctOn: vi.fn().mockReturnValueOnce(chain([{ productId: 1, variantId: 10 }])),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([{ id: 1, name: 'Pen' }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([])),
    } as unknown as CatalogExecutor;
    expect(
      await getCatalogSuggestionsRaw(
        { query: 'pe', normalizedTerm: 'pe', locale: 'en' },
        noImageExec,
      ),
    ).toEqual({ products: [{ id: 1, name: 'Pen', imageUrl: undefined }], categories: [] });

    const noVariantsExec = {
      selectDistinctOn: vi.fn().mockReturnValueOnce(chain([])),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([{ id: 1, name: 'Pen' }]))
        .mockReturnValueOnce(chain([])),
    } as unknown as CatalogExecutor;
    expect(
      await getCatalogSuggestionsRaw(
        { query: 'pe', normalizedTerm: 'pe', locale: 'en' },
        noVariantsExec,
      ),
    ).toEqual({ products: [{ id: 1, name: 'Pen', imageUrl: undefined }], categories: [] });
  });
});
