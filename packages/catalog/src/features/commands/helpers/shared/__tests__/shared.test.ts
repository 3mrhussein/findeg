import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '@findeg/domain-errors';
import { CATALOG_ERROR_CODES, VARIANT_HAS_INVENTORY_HISTORY_CODE } from '../../../constants';
import {
  checkProductActivation,
  commandNow,
  deriveVariantKey,
  ensureBrandExists,
  ensureCategoryExists,
  extractStockHistoryVariantIds,
  hasStockHistoryForVariant,
  insertVariantAttributesInTx,
  insertVariantImagesInTx,
  normalizeSku,
  nullablePrice,
  toBrandAuditSnapshot,
  toCategoryAuditSnapshot,
  toProductAuditSnapshot,
  validatePackRefs,
  validatePricePair,
  validateSkuAndPriceRows,
} from '../index';
import type { CatalogTransaction } from '../../../../../helpers/database';

function makeSelectTx(rowsQueue: unknown[][]) {
  let call = 0;
  const limit = vi.fn(() => Promise.resolve(rowsQueue[call++] ?? []));
  const where = vi.fn(() => {
    const result = Promise.resolve(rowsQueue[call] ?? []) as Promise<unknown[]> & {
      limit: typeof limit;
    };
    result.limit = limit;
    return result;
  });
  const from = vi.fn(() => ({ where }));
  const select = vi.fn(() => ({ from }));
  const values = vi.fn(() => Promise.resolve([]));
  const insert = vi.fn(() => ({ values }));
  return {
    tx: { select, insert } as unknown as CatalogTransaction,
    select,
    insert,
    values,
  };
}

describe('commands shared helpers', () => {
  it('resolves commandNow and normalizes SKUs and nullable prices', () => {
    const fixed = new Date('2027-01-01T00:00:00.000Z');
    expect(commandNow(fixed)).toBe(fixed);
    expect(commandNow()).toBeInstanceOf(Date);
    expect(normalizeSku('abc-123')).toBe('ABC-123');
    expect(nullablePrice(undefined)).toBeUndefined();
    expect(nullablePrice(null)).toBeNull();
    expect(nullablePrice(12.5)).toBe('12.5');
  });

  it('checks stock history from options and DomainError metadata', () => {
    expect(hasStockHistoryForVariant(1)).toBe(false);
    expect(hasStockHistoryForVariant(1, { hasStockHistory: true })).toBe(true);
    expect(hasStockHistoryForVariant(2, { variantIdsWithStockHistory: new Set([2, 3]) })).toBe(
      true,
    );
    expect(hasStockHistoryForVariant(4, { variantIdsWithStockHistory: [4, 5] })).toBe(true);
    expect(hasStockHistoryForVariant(9, { variantIdsWithStockHistory: [4, 5] })).toBe(false);

    class TestDomainError extends DomainError {}
    const errWithIds = new TestDomainError(VARIANT_HAS_INVENTORY_HISTORY_CODE, 'has history', {
      variantIds: [10, 'bad', 20],
    });
    expect(extractStockHistoryVariantIds(errWithIds)).toEqual([10, 20]);
    expect(extractStockHistoryVariantIds(new Error('other'))).toBeNull();
  });

  it('validates SKU and price pairs using domain rules', () => {
    expect(validateSkuAndPriceRows([{ sku: 'PEN-001', basePrice: 10, strikePrice: 15 }]).ok).toBe(
      true,
    );
    expect(validateSkuAndPriceRows([{ basePrice: 10, strikePrice: 5 }]).ok).toBe(false);
    expect(validateSkuAndPriceRows([{ sku: '' }]).ok).toBe(false);

    expect(validatePricePair('10.00', '15.00').ok).toBe(true);
    expect(validatePricePair('10.00', null).ok).toBe(true);
    const badPrice = validatePricePair('20.00', '10.00');
    expect(badPrice.ok).toBe(false);
    if (!badPrice.ok) {
      expect(badPrice.error.code).toBe(CATALOG_ERROR_CODES.VALIDATION_FAILED);
    }
  });

  it('checks category and brand existence', async () => {
    const { tx: nullTx } = makeSelectTx([]);
    expect((await ensureCategoryExists(nullTx, null)).ok).toBe(true);
    expect((await ensureBrandExists(nullTx, undefined)).ok).toBe(true);

    const { tx: missingTx } = makeSelectTx([[], []]);
    const catMiss = await ensureCategoryExists(missingTx, 99);
    expect(catMiss.ok).toBe(false);
    if (!catMiss.ok) expect(catMiss.error.code).toBe(CATALOG_ERROR_CODES.CATEGORY_NOT_FOUND);

    const brandMiss = await ensureBrandExists(missingTx, 88);
    expect(brandMiss.ok).toBe(false);
    if (!brandMiss.ok) expect(brandMiss.error.code).toBe(CATALOG_ERROR_CODES.BRAND_NOT_FOUND);

    const { tx: foundTx } = makeSelectTx([[{ id: 1 }], [{ id: 2 }]]);
    expect((await ensureCategoryExists(foundTx, 1)).ok).toBe(true);
    expect((await ensureBrandExists(foundTx, 2)).ok).toBe(true);
  });

  it('validates pack links and rejects chained or cross-product packs', async () => {
    const { tx } = makeSelectTx([
      [{ id: 50, productId: 1, baseVariantId: 10, baseUnitQuantity: 6 }],
    ]);
    // Chained pack: candidate -> 50 -> 10
    const chained = await validatePackRefs(
      tx,
      1,
      [{ id: 51, productId: 1, baseVariantId: 50, baseUnitQuantity: 2 }],
      [],
    );
    expect(chained.ok).toBe(false);
    if (!chained.ok) {
      expect(chained.error.code).toBe(CATALOG_ERROR_CODES.PACK_LINK_INVALID);
    }

    const { tx: validTx } = makeSelectTx([]);
    const valid = await validatePackRefs(
      validTx,
      1,
      [{ id: 12, productId: 1, baseVariantId: 10, baseUnitQuantity: 12 }],
      [
        { id: 10, productId: 1, baseVariantId: null, baseUnitQuantity: 1 },
        { id: 12, productId: 1, baseVariantId: 10, baseUnitQuantity: 12 },
      ],
    );
    expect(valid.ok).toBe(true);
  });

  it('checks product activation gate', () => {
    const blocked = checkProductActivation({
      productId: 1,
      slug: '',
      taxCategory: null,
      localizedName: { en: 'Pen', ar: '' },
      localizedDescription: { en: 'Desc', ar: 'وصف' },
      categoryIsActive: false,
      variants: [],
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.error.code).toBe(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED);
    }

    const allowed = checkProductActivation({
      productId: 1,
      slug: 'blue-pen',
      taxCategory: 'standard',
      localizedName: { en: 'Pen', ar: 'قلم' },
      localizedDescription: { en: 'Desc', ar: 'وصف' },
      categoryIsActive: true,
      variants: [
        {
          id: 10,
          isDefault: true,
          status: 'active',
          localizedLabel: { en: 'Default', ar: 'افتراضي' },
        },
      ],
    });
    expect(allowed.ok).toBe(true);
  });

  it('inserts variant images, attributes (including numeric valueNumber), derives keys, and builds audit snapshots', async () => {
    const { tx, insert, values } = makeSelectTx([
      [{ id: 7, dataType: 'enum' }],
      [{ id: 8, dataType: 'number' }],
      [],
    ]);
    await insertVariantImagesInTx(tx, 5, []);
    expect(insert).not.toHaveBeenCalled();

    await insertVariantImagesInTx(tx, 5, [{ url: 'https://img/1.png', displayOrder: 0 }]);
    const attrResult = await insertVariantAttributesInTx(tx, 5, [
      { attributeKey: 'color', value: 'Blue' },
      { attributeKey: 'tip_size_mm', value: '0.7' },
      { attributeKey: 'missing', value: 'X' },
    ]);
    expect(attrResult.ok).toBe(true);
    expect(values).toHaveBeenCalledTimes(3);
    expect(values).toHaveBeenNthCalledWith(3, {
      variantId: 5,
      attributeId: 8,
      valueText: '0.7',
      valueNumber: '0.7',
    });

    const invalidNum = makeSelectTx([[{ id: 8, dataType: 'number' }]]);
    const badAttr = await insertVariantAttributesInTx(invalidNum.tx, 5, [
      { attributeKey: 'tip_size_mm', value: 'not-a-number' },
    ]);
    expect(badAttr.ok).toBe(false);
    if (!badAttr.ok) {
      expect(badAttr.error.code).toBe('CATALOG_VALIDATION_FAILED');
    }

    expect(deriveVariantKey([])).toBe('default');
    expect(
      deriveVariantKey([
        { attributeKey: 'size', value: 'Large' },
        { attributeKey: 'color', value: 'Blue' },
      ]),
    ).toBe('blue-large');

    const now = new Date('2027-01-01T00:00:00.000Z');
    expect(
      toProductAuditSnapshot({
        id: 1,
        slug: 'p',
        taxCategory: 'standard',
        categoryId: 2,
        brandId: 3,
        isActive: true,
        firstActivatedAt: now,
      }),
    ).toEqual({
      id: 1,
      slug: 'p',
      taxCategory: 'standard',
      categoryId: 2,
      brandId: 3,
      isActive: true,
      firstActivatedAt: now.toISOString(),
    });
    expect(
      toCategoryAuditSnapshot({
        id: 1,
        slug: 'c',
        parentId: null,
        path: '/1/',
        depth: 0,
        sortOrder: 0,
        isActive: true,
        icon: null,
        localizedName: { en: 'C', ar: 'ف' },
        localizedDescription: {},
        createdAt: now,
        updatedAt: now,
      }).path,
    ).toBe('/1/');
    expect(
      toBrandAuditSnapshot({
        id: 1,
        slug: 'b',
        isActive: true,
        logoUrl: null,
        localizedName: { en: 'B', ar: 'ب' },
        localizedDescription: {},
        createdAt: now,
        updatedAt: now,
      }).slug,
    ).toBe('b');
  });
});
