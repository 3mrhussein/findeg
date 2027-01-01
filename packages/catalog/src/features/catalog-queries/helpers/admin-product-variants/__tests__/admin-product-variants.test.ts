import { describe, expect, it, vi } from 'vitest';
import {
  checkProductSlugAvailable,
  checkProductVariantSkuAvailable,
  deactivateProductVariant,
  getProductVariantAttributes,
  insertGeneratedProductVariants,
  updateProductVariantKey,
  upsertProductVariantImages,
} from '../index';
import type { CatalogTransaction } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ['from', 'innerJoin', 'where', 'limit', 'values', 'set', 'returning']) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('admin product variant queries', () => {
  it('handles availability, deactivation, attribute reads, generation, key updates, and images', async () => {
    const tx = {
      rollback: vi.fn(),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ id: 1 }]))
        .mockReturnValueOnce(chain([{ id: 1 }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ variantId: 10, key: 'color', valueText: 'Blue' }]))
        .mockReturnValueOnce(chain([{ id: 5 }])),
      insert: vi
        .fn()
        .mockReturnValueOnce(chain([{ id: 20 }]))
        .mockReturnValueOnce(chain(undefined))
        .mockReturnValueOnce(chain(undefined)),
      update: vi.fn().mockReturnValueOnce(chain(undefined)).mockReturnValueOnce(chain(undefined)),
      delete: vi.fn().mockImplementation(() => chain(undefined)),
    } as unknown as CatalogTransaction;

    expect(await checkProductSlugAvailable('pen', undefined, tx)).toBe(true);
    expect(await checkProductSlugAvailable('pen', 1, tx)).toBe(false);
    expect(await checkProductVariantSkuAvailable('PEN-1', 2, tx)).toBe(false);
    expect(await checkProductVariantSkuAvailable('PEN-2', undefined, tx)).toBe(true);
    await deactivateProductVariant(10, tx);
    expect(await getProductVariantAttributes(1, tx)).toEqual([
      { variantId: 10, key: 'color', valueText: 'Blue' },
    ]);
    expect(
      await insertGeneratedProductVariants(
        1,
        [
          {
            sku: 'PEN-B',
            variantKey: 'blue',
            localizedLabel: { en: 'Blue', ar: 'أزرق' },
            sortOrder: 0,
            isDefault: true,
            isActive: true,
            basePrice: 12,
            strikePrice: 15,
            costPrice: 8,
            weightGrams: 50,
            barcode: '123',
            attributes: [{ attributeKey: 'color', value: 'Blue' }],
          },
        ],
        tx,
      ),
    ).toEqual([20]);
    await updateProductVariantKey(20, 'blue-lg', tx);
    await upsertProductVariantImages(20, [{ url: '/a.png', alt: 'A', displayOrder: 0 }], tx);
    await upsertProductVariantImages(20, [], tx);

    const noAttrTx = {
      rollback: vi.fn(),
      insert: vi.fn().mockReturnValueOnce(chain([{ id: 21 }])),
      select: vi.fn().mockReturnValueOnce(chain([])),
    } as unknown as CatalogTransaction;
    expect(
      await insertGeneratedProductVariants(
        1,
        [
          {
            sku: 'PEN-C',
            variantKey: 'clear',
            localizedLabel: { en: 'Clear', ar: 'شفاف' },
            sortOrder: 1,
            isDefault: false,
            isActive: true,
            basePrice: 10,
            strikePrice: null,
            costPrice: null,
            weightGrams: null,
            barcode: null,
            attributes: [{ attributeKey: 'missing', value: 'X' }],
          },
        ],
        noAttrTx,
      ),
    ).toEqual([21]);
    await expect(
      insertGeneratedProductVariants(
        1,
        [
          {
            sku: 'PEN-D',
            variantKey: 'd',
            localizedLabel: { en: 'D', ar: 'د' },
            sortOrder: 2,
            isDefault: false,
            isActive: true,
            basePrice: 10,
            attributes: [],
          },
        ],
        {
          rollback: vi.fn(),
          insert: vi.fn().mockReturnValueOnce(chain([])),
        } as unknown as CatalogTransaction,
      ),
    ).rejects.toThrow('Failed to insert generated variant');
  });
});
