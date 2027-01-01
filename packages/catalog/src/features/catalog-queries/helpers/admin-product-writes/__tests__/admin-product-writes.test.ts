import { describe, expect, it, vi } from 'vitest';
import {
  bulkActivateProducts,
  bulkDeactivateProducts,
  bulkDeleteProducts,
  createProductWithVariantsInDb,
  duplicateProductWithVariants,
  insertProductVariantInTx,
  updateProductWithVariantsInDb,
} from '../index';
import type { CatalogTransaction } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ['from', 'where', 'orderBy', 'limit', 'for', 'values', 'set', 'returning']) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('admin product write queries', () => {
  it('inserts product with variants, updates, duplicates, and runs bulk actions', async () => {
    const beforeDelete = vi.fn().mockResolvedValue(undefined);
    const tx = {
      rollback: vi.fn(),
      select: vi
        .fn()
        // insertProductVariantInTx attr lookup
        .mockReturnValueOnce(chain([{ id: 7 }]))
        // createProductWithVariantsInDb attr lookup
        .mockReturnValueOnce(chain([{ id: 7 }]))
        // updateProductWithVariantsInDb priceRows lock
        .mockReturnValueOnce(chain([{ id: 10, basePrice: '10.00', strikePrice: '20.00' }]))
        // duplicateProductWithVariants existing product
        .mockReturnValueOnce(
          chain([
            {
              id: 1,
              slug: 'pen',
              localizedName: { en: 'Pen', ar: 'قلم' },
              localizedDescription: { en: '' },
              localizedLongDescription: { en: '' },
              categoryId: 2,
              brandId: 3,
            },
          ]),
        )
        // duplicateProductWithVariants variants
        .mockReturnValueOnce(
          chain([
            {
              id: 10,
              sku: 'PEN-1',
              variantKey: 'default',
              localizedLabel: { en: 'Default' },
              isDefault: true,
              mediaSet: null,
              isActive: true,
              basePrice: '10.00',
              strikePrice: null,
              costPrice: null,
              weightGrams: null,
              barcode: null,
              sortOrder: 0,
            },
          ]),
        )
        // duplicateProductWithVariants images
        .mockReturnValueOnce(chain([{ url: '/p.png', alt: 'p', displayOrder: 0 }]))
        // bulkDeleteProducts variants
        .mockReturnValueOnce(chain([{ id: 10 }])),
      insert: vi.fn().mockImplementation(() => chain([{ id: 10 }])),
      update: vi.fn().mockImplementation(() => chain(undefined)),
      delete: vi.fn().mockImplementation(() => chain(undefined)),
    } as unknown as CatalogTransaction;

    const variant = {
      sku: 'pen-1',
      localizedLabel: { en: 'Default', ar: 'افتراضي' },
      isDefault: true,
      isActive: true,
      basePrice: 10,
      images: [{ url: '/p.png', displayOrder: 0 }],
      attributes: [{ attributeKey: 'color', value: 'Blue' }],
    };

    expect(await insertProductVariantInTx(tx, 1, variant, 0)).toBe(10);
    expect(
      await createProductWithVariantsInDb(
        {
          localizedName: { en: 'Pen' },
          tagIds: [1],
          isActive: true,
          pricingMode: 'shared',
          sharedBasePrice: 12,
          variants: [variant],
        },
        tx,
      ),
    ).toBe(10);

    await updateProductWithVariantsInDb(
      1,
      {
        localizedName: { en: 'Pen 2' },
        tagIds: [2],
        isActive: true,
        variantsToDeactivate: [11],
        variantsToDelete: [12],
        variants: [
          {
            id: 10,
            basePrice: 15,
            strikePrice: 25,
            images: [{ url: '/p2.png', displayOrder: 0 }],
          },
        ],
      },
      beforeDelete,
      tx,
    );
    expect(beforeDelete).toHaveBeenCalledWith(tx, [12]);

    expect(await duplicateProductWithVariants(1, tx)).toEqual({ newId: 10 });
    await expect(
      duplicateProductWithVariants(999, {
        rollback: vi.fn(),
        select: vi.fn().mockReturnValueOnce(chain([])),
      } as unknown as CatalogTransaction),
    ).rejects.toThrow('Product 999 not found');

    // Create with per-variant pricing and no tags/images/attributes
    await createProductWithVariantsInDb(
      {
        localizedName: { en: 'Solo' },
        tagIds: [],
        isActive: false,
        pricingMode: 'per-variant',
        variants: [
          {
            sku: 'solo-1',
            localizedLabel: { en: 'Solo', ar: 'مفرد' },
            isDefault: false,
            isActive: true,
            basePrice: 5,
            strikePrice: 10,
            costPrice: 3,
            weightGrams: 50,
            barcode: '123',
            images: [],
            attributes: [],
          },
        ],
      },
      tx,
    );

    // Update creating a new variant & clearing strikePrice to null
    await updateProductWithVariantsInDb(
      1,
      {
        slug: 'pen-2',
        categoryId: 2,
        brandId: 3,
        localizedDescription: { en: 'd' },
        localizedLongDescription: { en: 'ld' },
        variants: [
          {
            id: 10,
            strikePrice: null,
            costPrice: 4,
            images: [],
          },
          {
            sku: 'new-1',
            localizedLabel: { en: 'New', ar: 'جديد' },
            isDefault: false,
            isActive: true,
            basePrice: 9,
            images: [],
            attributes: [],
          },
        ],
      },
      beforeDelete,
      {
        ...tx,
        select: vi
          .fn()
          .mockReturnValueOnce(chain([{ id: 10, basePrice: '10.00', strikePrice: '20.00' }])),
      },
    );

    await bulkActivateProducts([], tx);
    await bulkActivateProducts([1], tx);
    await bulkDeactivateProducts([], tx);
    await bulkDeactivateProducts([1], tx);
    await bulkDeleteProducts([], beforeDelete, tx);
    await bulkDeleteProducts([1], beforeDelete, tx);
  });
});
