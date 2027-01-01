import { describe, expect, it, vi } from 'vitest';
import { getAdminProductForEditRaw, getAdminProductsListRaw } from '../index';
import type { CatalogExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of [
    'from',
    'innerJoin',
    'leftJoin',
    'where',
    'groupBy',
    'orderBy',
    'limit',
    'offset',
    'as',
  ]) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('admin product read queries', () => {
  it('loads edit product via parallel typed selects without .query.*', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([])) // missing product
        .mockReturnValueOnce(chain([{ id: 1, slug: 'pen' }]))
        .mockReturnValueOnce(chain([{ id: 10, productId: 1 }]))
        .mockReturnValueOnce(
          chain([{ productTag: { productId: 1, tagId: 5 }, tag: { id: 5, key: 'new' } }]),
        )
        .mockReturnValueOnce(chain([{ id: 100, variantId: 10, url: '/img.png', displayOrder: 0 }]))
        .mockReturnValueOnce(
          chain([
            {
              variantAttribute: { variantId: 10, attributeId: 3, valueText: 'Blue' },
              definition: { id: 3, key: 'color' },
            },
          ]),
        ),
    } as unknown as CatalogExecutor;

    expect(await getAdminProductForEditRaw(999, exec)).toBeNull();
    const edit = await getAdminProductForEditRaw(1, exec);
    expect(edit).toMatchObject({
      id: 1,
      variants: [
        {
          id: 10,
          images: [{ id: 100, url: '/img.png' }],
          attributes: [{ attributeId: 3, valueText: 'Blue', definition: { key: 'color' } }],
        },
      ],
      tags: [{ tagId: 5, tag: { id: 5, key: 'new' } }],
    });
  });

  it('lists products with filters and batch-hydrates stock through injected port', async () => {
    const updatedAt = new Date('2027-01-01T00:00:00.000Z');
    const stockPort = vi.fn().mockResolvedValue(new Map([[10, 7]]));
    const exec = {
      selectDistinctOn: vi
        .fn()
        .mockReturnValue(chain({ productId: 'x', sku: 'x', basePrice: '1', url: 'u' })),
      select: vi
        .fn()
        .mockReturnValueOnce(chain({})) // skuMatch
        .mockReturnValueOnce(chain({})) // hasImages
        .mockReturnValueOnce(chain({})) // hasPrice
        .mockReturnValueOnce(chain({})) // variantStatsSub
        .mockReturnValueOnce(chain({})) // imageStatsSub
        .mockReturnValueOnce(
          chain([
            {
              id: 1,
              localizedName: { en: 'Pen', ar: 'قلم' },
              categoryId: 2,
              categoryName: 'Pens',
              brandId: 3,
              brandName: 'Acme',
              isActive: true,
              updatedAt,
              defaultVariantSku: 'PEN-1',
              defaultVariantPrice: '15.00',
              variantCount: 1,
              hasImages: true,
              thumbnailUrl: '/p.png',
            },
          ]),
        )
        .mockReturnValueOnce(chain([{ total: 1 }]))
        .mockReturnValueOnce(chain([{ id: 10, productId: 1 }])),
    } as unknown as CatalogExecutor;

    const result = await getAdminProductsListRaw(
      {
        search: 'pen',
        categoryIds: [2],
        brandIds: [3],
        status: 'active',
        completeness: 'complete',
        sortBy: 'price',
        sortDir: 'asc',
      },
      exec,
      stockPort,
    );

    expect(stockPort).toHaveBeenCalledWith([10]);
    expect(result.total).toBe(1);
    expect(result.rows[0]).toMatchObject({ id: 1, totalStock: 7, defaultVariantPrice: 15 });
  });

  it('sorts products by hydrated stock when sortBy=stock and stock port is supplied', async () => {
    const t = new Date('2027-01-01T00:00:00.000Z');
    const stockPort = vi.fn().mockResolvedValue(
      new Map([
        [10, 1],
        [20, 9],
      ]),
    );
    const exec = {
      selectDistinctOn: vi.fn().mockReturnValue(chain({})),
      select: vi
        .fn()
        .mockReturnValueOnce(
          chain([
            { id: 1, updatedAt: t },
            { id: 2, updatedAt: t },
          ]),
        )
        .mockReturnValueOnce(
          chain([
            { id: 10, productId: 1 },
            { id: 20, productId: 2 },
          ]),
        )
        .mockReturnValueOnce(chain({})) // variantStatsSub
        .mockReturnValueOnce(chain({})) // imageStatsSub
        .mockReturnValueOnce(
          chain([
            {
              id: 1,
              localizedName: { en: 'Low' },
              updatedAt: t,
              variantCount: 1,
              hasImages: false,
            },
            {
              id: 2,
              localizedName: { en: 'High' },
              updatedAt: t,
              variantCount: 1,
              hasImages: false,
            },
          ]),
        ),
    } as unknown as CatalogExecutor;

    const res = await getAdminProductsListRaw(
      { sortBy: 'stock', sortDir: 'desc', page: 1, pageSize: 10 },
      exec,
      stockPort,
    );
    expect(res.rows.map((r) => r.id)).toEqual([2, 1]);
    expect(res.rows.map((r) => r.totalStock)).toEqual([9, 1]);

    // Cover completeness switch branches and empty stock sort
    const branchesExec = {
      selectDistinctOn: vi.fn().mockReturnValue(chain({})),
      select: vi.fn().mockReturnValue(chain([])),
    } as unknown as CatalogExecutor;

    for (const completeness of ['no-category', 'draft', 'no-images', 'no-price'] as const) {
      await getAdminProductsListRaw(
        { completeness, status: 'inactive', sortBy: 'name' },
        branchesExec,
      );
    }
    expect(await getAdminProductsListRaw({ sortBy: 'stock' }, branchesExec, stockPort)).toEqual({
      rows: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
    expect(await getAdminProductsListRaw({ sortBy: 'updatedAt' }, branchesExec)).toEqual({
      rows: [],
      total: 0,
      page: 1,
      pageSize: 20,
    });
  });
});
