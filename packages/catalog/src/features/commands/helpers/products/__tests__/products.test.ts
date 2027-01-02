import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@findeg/domain-errors';
import type { CatalogExecutor } from '../../../../../helpers/database';
import { CATALOG_ERROR_CODES, VARIANT_HAS_INVENTORY_HISTORY_CODE } from '../../../constants';
import {
  bulkActivateProducts,
  bulkDeactivateProducts,
  bulkDeleteProducts,
  createProduct,
  deleteProduct,
  duplicateProduct,
  setProductStatus,
  updateProduct,
} from '../index';

const eventMocks = vi.hoisted(() => ({
  recordCatalogMutation: vi.fn(),
}));

vi.mock('../../../../events', () => ({
  recordCatalogMutation: eventMocks.recordCatalogMutation,
}));

function makeTxExecutor(config: {
  selectQueue?: unknown[][];
  insertReturningQueue?: unknown[][];
  updateReturningQueue?: unknown[][];
}) {
  let selectIdx = 0;
  let insertIdx = 0;
  let updateIdx = 0;
  const selectQueue = config.selectQueue ?? [];
  const insertReturningQueue = config.insertReturningQueue ?? [];
  const updateReturningQueue = config.updateReturningQueue ?? [];
  const nextRows = () => selectQueue[selectIdx++] ?? [];

  const select = vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => {
        const rows = nextRows();
        const promise = Promise.resolve(rows) as Promise<unknown[]> & {
          limit: () => Promise<unknown[]>;
          for: () => Promise<unknown[]>;
          orderBy: () => Promise<unknown[]> & { for: () => Promise<unknown[]> };
        };
        promise.limit = vi.fn(() => Promise.resolve(rows));
        promise.for = vi.fn(() => Promise.resolve(rows));
        promise.orderBy = vi.fn(() => {
          const ordered = Promise.resolve(rows) as Promise<unknown[]> & {
            for: () => Promise<unknown[]>;
          };
          ordered.for = vi.fn(() => Promise.resolve(rows));
          return ordered;
        });
        return promise;
      }),
    })),
  }));

  const insert = vi.fn(() => ({
    values: vi.fn(() => {
      const promise = Promise.resolve([]) as unknown as Promise<unknown[]> & {
        returning: () => Promise<unknown[]>;
      };
      promise.returning = vi.fn(() => Promise.resolve(insertReturningQueue[insertIdx++] ?? []));
      return promise;
    }),
  }));

  const update = vi.fn(() => ({
    set: vi.fn(() => ({
      where: vi.fn(() => {
        const promise = Promise.resolve([]) as unknown as Promise<unknown[]> & {
          returning: () => Promise<unknown[]>;
        };
        promise.returning = vi.fn(() => Promise.resolve(updateReturningQueue[updateIdx++] ?? []));
        return promise;
      }),
    })),
  }));

  const del = vi.fn(() => ({
    where: vi.fn(() => Promise.resolve([])),
  }));

  const tx = { select, insert, update, delete: del };
  const executor = {
    transaction: vi.fn(async (cb: (t: unknown) => Promise<unknown>) => cb(tx)),
  } as unknown as CatalogExecutor;

  return { executor, del, update, insert };
}

class TestDomainError extends DomainError {}

const actor = { userId: 1 };
const now = new Date('2027-01-01T00:00:00.000Z');

describe('product commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const baseProductRow = {
    id: 10,
    slug: 'blue-pen',
    taxCategory: 'standard',
    categoryId: 1,
    brandId: 2,
    isActive: false,
    firstActivatedAt: null as Date | null,
    localizedName: { en: 'Blue Pen', ar: 'قلم أزرق' },
    localizedDescription: { en: 'Smooth', ar: 'سلس' },
    localizedLongDescription: {},
    createdAt: now,
    updatedAt: now,
  };

  const baseVariantRow = {
    id: 100,
    productId: 10,
    sku: 'PEN-001',
    variantKey: 'default',
    localizedLabel: { en: 'Default', ar: 'افتراضي' },
    sortOrder: 0,
    isDefault: true,
    isActive: true,
    baseVariantId: null as number | null,
    baseUnitQuantity: 1,
    basePrice: '10.00',
    strikePrice: null as string | null,
    costPrice: null as string | null,
    weightGrams: null as number | null,
    barcode: null as string | null,
    mediaSet: {},
    firstActivatedAt: null as Date | null,
    createdAt: now,
    updatedAt: now,
  };

  it('creates an active product when activation gate passes and rejects invalid SKU/slug', async () => {
    const { executor: badSku } = makeTxExecutor({});
    const invalidSku = await createProduct(
      actor,
      {
        localizedName: { en: 'Pen', ar: 'قلم' },
        isActive: false,
        pricingMode: 'per-variant',
        variants: [{ sku: '', localizedLabel: { en: 'Default' }, basePrice: 10 }],
      },
      { executor: badSku, now },
    );
    expect(invalidSku.ok).toBe(false);

    const { executor: okExec } = makeTxExecutor({
      selectQueue: [[{ id: 1, isActive: true }], [{ id: 2 }], [], []],
      insertReturningQueue: [[{ id: 10 }], [{ id: 100 }]],
    });
    const created = await createProduct(
      actor,
      {
        localizedName: { en: 'Blue Pen', ar: 'قلم أزرق' },
        localizedDescription: { en: 'Smooth', ar: 'سلس' },
        slug: 'blue-pen',
        taxCategory: 'standard',
        categoryId: 1,
        brandId: 2,
        tagIds: [5],
        isActive: true,
        pricingMode: 'shared',
        sharedBasePrice: 10,
        variants: [
          {
            sku: 'pen-001',
            localizedLabel: { en: 'Default', ar: 'افتراضي' },
            isDefault: true,
            isActive: true,
            basePrice: 5,
          },
        ],
      },
      { executor: okExec, now },
    );
    expect(created).toEqual({ ok: true, data: { productId: 10 } });
    expect(eventMocks.recordCatalogMutation).toHaveBeenCalledTimes(1);
  });

  it('enforces post-activation locks and pre-activation stock history guards on updateProduct', async () => {
    const activatedProduct = { ...baseProductRow, isActive: true, firstActivatedAt: now };
    const activatedVariant = { ...baseVariantRow, firstActivatedAt: now };

    const { executor: skuLockedExec } = makeTxExecutor({
      selectQueue: [[activatedProduct], [{ id: 1, isActive: true }], [activatedVariant]],
    });
    const skuLocked = await updateProduct(
      actor,
      10,
      { variants: [{ id: 100, sku: 'PEN-002' }] },
      { executor: skuLockedExec, now },
    );
    expect(skuLocked.ok).toBe(false);
    if (!skuLocked.ok) {
      expect(skuLocked.error.code).toBe(CATALOG_ERROR_CODES.FIELD_LOCKED_AFTER_ACTIVATION);
    }

    const { executor: histExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow]],
    });
    const relinkWithHistory = await updateProduct(
      actor,
      10,
      { variants: [{ id: 100, baseVariantId: 99, baseUnitQuantity: 6 }] },
      { executor: histExec, now, variantIdsWithStockHistory: new Set([100]) },
    );
    expect(relinkWithHistory.ok).toBe(false);
    if (!relinkWithHistory.ok) {
      expect(relinkWithHistory.error.code).toBe(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY);
    }

    const { executor: delActExec } = makeTxExecutor({
      selectQueue: [[activatedProduct], [{ id: 1, isActive: true }], [activatedVariant]],
    });
    const delActivated = await updateProduct(
      actor,
      10,
      { variantsToDelete: [100] },
      { executor: delActExec, now },
    );
    expect(delActivated.ok).toBe(false);
    if (!delActivated.ok) {
      expect(delActivated.error.code).toBe(CATALOG_ERROR_CODES.CANNOT_DELETE_ACTIVATED);
    }

    const { executor: okUpdateExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow]],
      updateReturningQueue: [[{ ...baseProductRow, isActive: true, firstActivatedAt: now }]],
    });
    const updated = await updateProduct(
      actor,
      10,
      { isActive: true },
      { executor: okUpdateExec, now },
    );
    expect(updated).toEqual({ ok: true, data: { productId: 10 } });
  });

  it('handles setProductStatus, duplicateProduct, bulkActivate/Deactivate/Delete, and deleteProduct', async () => {
    const { executor: statusExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow]],
      updateReturningQueue: [[{ ...baseProductRow, isActive: true, firstActivatedAt: now }]],
    });
    const statusRes = await setProductStatus(
      actor,
      { id: 10, isActive: true },
      { executor: statusExec, now },
    );
    expect(statusRes).toEqual({ ok: true, data: { productId: 10, isActive: true } });

    const { executor: dupExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [baseVariantRow], [], [{ tagId: 3 }]],
      insertReturningQueue: [[{ id: 11 }], [{ id: 101 }]],
    });
    const dupRes = await duplicateProduct(actor, 10, { executor: dupExec, now });
    expect(dupRes).toEqual({ ok: true, data: { newId: 11 } });

    const { executor: bulkActExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [baseVariantRow], [{ id: 1, isActive: true }]],
    });
    const bulkAct = await bulkActivateProducts(actor, [10], { executor: bulkActExec, now });
    expect(bulkAct).toEqual({ ok: true, data: { count: 1, productIds: [10] } });

    const { executor: bulkDeactExec } = makeTxExecutor({
      selectQueue: [[baseProductRow]],
    });
    const bulkDeact = await bulkDeactivateProducts(actor, [10], { executor: bulkDeactExec, now });
    expect(bulkDeact).toEqual({ ok: true, data: { count: 1, productIds: [10] } });

    const { executor: hookFailExec } = makeTxExecutor({
      selectQueue: [[{ id: 10, firstActivatedAt: null }], [{ id: 100, firstActivatedAt: null }]],
    });
    const hookFail = await deleteProduct(actor, 10, {
      executor: hookFailExec,
      now,
      beforeDeleteVariants: () =>
        Promise.reject(
          new TestDomainError(VARIANT_HAS_INVENTORY_HISTORY_CODE, 'history', {
            variantIds: [100],
          }),
        ),
    });
    expect(hookFail.ok).toBe(false);
    if (!hookFail.ok) expect(hookFail.error.code).toBe(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY);

    const { executor: delOkExec, del } = makeTxExecutor({
      selectQueue: [[{ id: 10, firstActivatedAt: null }], [{ id: 100, firstActivatedAt: null }]],
    });
    const delOk = await bulkDeleteProducts(actor, [10], { executor: delOkExec, now });
    expect(delOk).toEqual({ ok: true, data: { count: 1, productIds: [10] } });
    expect(del).toHaveBeenCalledTimes(1);

    const { executor: singleDelExec } = makeTxExecutor({
      selectQueue: [[{ id: 10, firstActivatedAt: null }], [{ id: 100, firstActivatedAt: null }]],
    });
    const singleDel = await deleteProduct(actor, 10, { executor: singleDelExec, now });
    expect(singleDel).toEqual({ ok: true, data: { productId: 10 } });

    const { executor: actDelExec } = makeTxExecutor({
      selectQueue: [[{ id: 10, firstActivatedAt: now }]],
    });
    const actDel = await deleteProduct(actor, 10, { executor: actDelExec, now });
    expect(actDel.ok).toBe(false);
    if (!actDel.ok) expect(actDel.error.code).toBe(CATALOG_ERROR_CODES.CANNOT_DELETE_ACTIVATED);

    const { executor: bulkEmptyExec } = makeTxExecutor({});
    expect(await bulkActivateProducts(actor, [], { executor: bulkEmptyExec, now })).toEqual({
      ok: true,
      data: { count: 0, productIds: [] },
    });
    expect(await bulkDeactivateProducts(actor, [], { executor: bulkEmptyExec, now })).toEqual({
      ok: true,
      data: { count: 0, productIds: [] },
    });
    expect(await bulkDeleteProducts(actor, [], { executor: bulkEmptyExec, now })).toEqual({
      ok: true,
      data: { count: 0, productIds: [] },
    });

    const { executor: dupMissExec } = makeTxExecutor({ selectQueue: [[]] });
    expect((await duplicateProduct(actor, 99, { executor: dupMissExec, now })).ok).toBe(false);

    const { executor: actFailExec } = makeTxExecutor({
      selectQueue: [[{ ...baseProductRow, slug: '', taxCategory: null }], [baseVariantRow], []],
    });
    const actFail = await bulkActivateProducts(actor, [10], { executor: actFailExec, now });
    expect(actFail.ok).toBe(false);
    if (!actFail.ok) expect(actFail.error.code).toBe(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED);

    const { executor: addVarExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow], [], []],
      insertReturningQueue: [[{ id: 102 }]],
      updateReturningQueue: [[baseProductRow]],
    });
    const addedVar = await updateProduct(
      actor,
      10,
      {
        variants: [
          { id: 100, basePrice: 12 },
          {
            sku: 'PEN-002',
            localizedLabel: { en: 'Red', ar: 'أحمر' },
            basePrice: 14,
            isDefault: false,
            isActive: true,
          },
        ],
        tagIds: [1],
      },
      { executor: addVarExec, now },
    );
    expect(addedVar).toEqual({ ok: true, data: { productId: 10 } });
  });

  it('covers product conflict, missing, and draft variant deletion branches', async () => {
    const { executor: slugConflictExec } = makeTxExecutor({
      selectQueue: [[{ id: 1, isActive: true }], [{ id: 2 }], [{ id: 99 }]],
    });
    const slugConflict = await createProduct(
      actor,
      {
        localizedName: { en: 'Pen', ar: 'قلم' },
        slug: 'pen',
        categoryId: 1,
        brandId: 2,
        isActive: false,
        pricingMode: 'per-variant',
        variants: [{ sku: 'PEN-1', localizedLabel: { en: 'D' }, basePrice: 10 }],
      },
      { executor: slugConflictExec, now },
    );
    expect(slugConflict.ok).toBe(false);
    if (!slugConflict.ok) expect(slugConflict.error.code).toBe(CATALOG_ERROR_CODES.SLUG_CONFLICT);

    const { executor: skuConflictExec } = makeTxExecutor({
      selectQueue: [[{ sku: 'PEN-1' }]],
    });
    const skuConflict = await createProduct(
      actor,
      {
        localizedName: { en: 'Pen', ar: 'قلم' },
        isActive: false,
        pricingMode: 'per-variant',
        variants: [{ sku: 'PEN-1', localizedLabel: { en: 'D' }, basePrice: 10 }],
      },
      { executor: skuConflictExec, now },
    );
    expect(skuConflict.ok).toBe(false);
    if (!skuConflict.ok) expect(skuConflict.error.code).toBe(CATALOG_ERROR_CODES.SKU_CONFLICT);

    const { executor: updMissExec } = makeTxExecutor({ selectQueue: [[]] });
    expect(
      (await updateProduct(actor, 99, { isActive: false }, { executor: updMissExec, now })).ok,
    ).toBe(false);

    const activatedProduct = { ...baseProductRow, isActive: true, firstActivatedAt: now };
    const activatedVariant = { ...baseVariantRow, firstActivatedAt: now };
    const { executor: baseLockExec } = makeTxExecutor({
      selectQueue: [[activatedProduct], [{ id: 1, isActive: true }], [activatedVariant]],
    });
    const baseLock = await updateProduct(
      actor,
      10,
      { variants: [{ id: 100, baseVariantId: 99, baseUnitQuantity: 6 }] },
      { executor: baseLockExec, now },
    );
    expect(baseLock.ok).toBe(false);
    if (!baseLock.ok) {
      expect(baseLock.error.code).toBe(CATALOG_ERROR_CODES.FIELD_LOCKED_AFTER_ACTIVATION);
    }

    const beforeDeleteVariants = vi.fn(() => Promise.resolve(undefined));
    const { executor: delDraftVarExec } = makeTxExecutor({
      selectQueue: [
        [baseProductRow],
        [{ id: 1, isActive: true }],
        [baseVariantRow, { ...baseVariantRow, id: 101, sku: 'PEN-2', isDefault: false }],
      ],
      updateReturningQueue: [[baseProductRow]],
    });
    const delDraftVar = await updateProduct(
      actor,
      10,
      { variantsToDelete: [101], variantsToDeactivate: [100] },
      { executor: delDraftVarExec, now, beforeDeleteVariants },
    );
    expect(delDraftVar).toEqual({ ok: true, data: { productId: 10 } });
    expect(beforeDeleteVariants).toHaveBeenCalledWith(expect.anything(), [101]);

    const { executor: bulkMissExec } = makeTxExecutor({ selectQueue: [[]] });
    expect((await bulkActivateProducts(actor, [99], { executor: bulkMissExec, now })).ok).toBe(
      false,
    );
    expect(
      (
        await bulkDeactivateProducts(actor, [99], {
          executor: makeTxExecutor({ selectQueue: [[]] }).executor,
          now,
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await bulkDeleteProducts(actor, [99], {
          executor: makeTxExecutor({ selectQueue: [[]] }).executor,
          now,
        })
      ).ok,
    ).toBe(false);

    // Pre-activation delete with empty variants & hasStockHistory: true
    const { executor: emptyVarHistExec } = makeTxExecutor({
      selectQueue: [[{ id: 10, firstActivatedAt: null }], []],
    });
    const emptyVarHist = await bulkDeleteProducts(actor, [10], {
      executor: emptyVarHistExec,
      now,
      hasStockHistory: true,
    });
    expect(emptyVarHist.ok).toBe(false);
    if (!emptyVarHist.ok)
      expect(emptyVarHist.error.code).toBe(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY);

    // Update product slug conflict
    const { executor: updSlugConflictExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [{ id: 99 }]],
    });
    const updSlugConflict = await updateProduct(
      actor,
      10,
      { slug: 'taken' },
      { executor: updSlugConflictExec, now },
    );
    expect(updSlugConflict.ok).toBe(false);
    if (!updSlugConflict.ok) {
      expect(updSlugConflict.error.code).toBe(CATALOG_ERROR_CODES.SLUG_CONFLICT);
    }

    // Update product with missing category
    const { executor: updCatMissExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], []],
    });
    expect(
      (await updateProduct(actor, 10, { categoryId: 999 }, { executor: updCatMissExec, now })).ok,
    ).toBe(false);

    // Update product with missing brand
    const { executor: updBrandMissExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], []],
    });
    expect(
      (await updateProduct(actor, 10, { brandId: 999 }, { executor: updBrandMissExec, now })).ok,
    ).toBe(false);

    // Update product with missing variant id
    const { executor: missVarExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow]],
    });
    const missVar = await updateProduct(
      actor,
      10,
      { variants: [{ id: 999, basePrice: 10 }] },
      { executor: missVarExec, now },
    );
    expect(missVar.ok).toBe(false);
    if (!missVar.ok) expect(missVar.error.code).toBe(CATALOG_ERROR_CODES.NOT_FOUND);

    // Update product deleting a base variant still referenced by a pack
    const packVar = {
      ...baseVariantRow,
      id: 101,
      sku: 'PACK-6',
      isDefault: false,
      baseVariantId: 100,
      baseUnitQuantity: 6,
    };
    const { executor: packBaseDelExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow, packVar]],
    });
    const packBaseDel = await updateProduct(
      actor,
      10,
      { variantsToDelete: [100] },
      { executor: packBaseDelExec, now },
    );
    expect(packBaseDel.ok).toBe(false);
    if (!packBaseDel.ok) expect(packBaseDel.error.code).toBe(CATALOG_ERROR_CODES.PACK_LINK_INVALID);

    // Update product with beforeDeleteVariants throwing stock history error
    const { executor: hookUpdExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow]],
    });
    const hookUpd = await updateProduct(
      actor,
      10,
      { variantsToDelete: [100] },
      {
        executor: hookUpdExec,
        now,
        beforeDeleteVariants: () =>
          Promise.reject(
            new TestDomainError(VARIANT_HAS_INVENTORY_HISTORY_CODE, 'history', {
              variantIds: [100],
            }),
          ),
      },
    );
    expect(hookUpd.ok).toBe(false);
    if (!hookUpd.ok) expect(hookUpd.error.code).toBe(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY);

    // Bulk delete with beforeDeleteVariants throwing stock history error
    const { executor: bulkHookExec } = makeTxExecutor({
      selectQueue: [[{ id: 10, firstActivatedAt: null }], [{ id: 100, firstActivatedAt: null }]],
    });
    const bulkHook = await bulkDeleteProducts(actor, [10], {
      executor: bulkHookExec,
      now,
      beforeDeleteVariants: () =>
        Promise.reject(
          new TestDomainError(VARIANT_HAS_INVENTORY_HISTORY_CODE, 'history', {
            variantIds: [100],
          }),
        ),
    });
    expect(bulkHook.ok).toBe(false);
    if (!bulkHook.ok) expect(bulkHook.error.code).toBe(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY);

    // createProduct: duplicate SKU in batch, invalid activation, missing category, pack candidate
    expect(
      (
        await createProduct(
          actor,
          {
            localizedName: { en: 'P', ar: 'م' },
            isActive: false,
            pricingMode: 'per-variant',
            variants: [
              { sku: 'DUP', localizedLabel: { en: 'A' }, basePrice: 10 },
              { sku: 'dup', localizedLabel: { en: 'B' }, basePrice: 10 },
            ],
          },
          { executor: makeTxExecutor({}).executor, now },
        )
      ).ok,
    ).toBe(false);

    expect(
      (
        await createProduct(
          actor,
          {
            localizedName: { en: 'P', ar: 'م' },
            categoryId: 999,
            isActive: false,
            pricingMode: 'per-variant',
            variants: [{ sku: 'S1', localizedLabel: { en: 'A' }, basePrice: 10 }],
          },
          { executor: makeTxExecutor({ selectQueue: [[]] }).executor, now },
        )
      ).ok,
    ).toBe(false);

    expect(
      (
        await createProduct(
          actor,
          {
            localizedName: { en: 'P', ar: 'م' },
            brandId: 999,
            isActive: false,
            pricingMode: 'per-variant',
            variants: [{ sku: 'S1', localizedLabel: { en: 'A' }, basePrice: 10 }],
          },
          { executor: makeTxExecutor({ selectQueue: [[]] }).executor, now },
        )
      ).ok,
    ).toBe(false);

    expect(
      (
        await createProduct(
          actor,
          {
            localizedName: { en: 'P', ar: '' },
            isActive: true,
            pricingMode: 'per-variant',
            variants: [{ sku: 'S1', localizedLabel: { en: 'A' }, basePrice: 10 }],
          },
          { executor: makeTxExecutor({ selectQueue: [[]] }).executor, now },
        )
      ).ok,
    ).toBe(false);

    // updateProduct: full variant field updates + images + attributes + activating product
    const { executor: fullUpdExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [{ id: 2 }], [baseVariantRow]],
      updateReturningQueue: [[{ ...baseProductRow, isActive: true, firstActivatedAt: now }]],
    });
    expect(
      (
        await updateProduct(
          actor,
          10,
          {
            localizedName: { en: 'Blue Pen 2', ar: 'قلم 2' },
            localizedDescription: { en: 'D2', ar: 'و2' },
            localizedLongDescription: { en: 'LD', ar: 'ط' },
            slug: 'blue-pen',
            taxCategory: 'exempt',
            brandId: 2,
            isActive: true,
            variants: [
              {
                id: 100,
                sku: 'PEN-001',
                localizedLabel: { en: 'Def', ar: 'اف' },
                sortOrder: 1,
                isDefault: true,
                isActive: true,
                basePrice: 15,
                strikePrice: 20,
                costPrice: 8,
                weightGrams: 20,
                barcode: '999',
                mediaSet: { primary: 'x' },
                images: [{ url: 'https://img/1.png', displayOrder: 0 }],
                attributes: [],
              },
            ],
          },
          { executor: fullUpdExec, now },
        )
      ).ok,
    ).toBe(true);

    // Delete draft variant with stock history
    const { executor: delVarHistExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow]],
    });
    const delVarHist = await updateProduct(
      actor,
      10,
      { variantsToDelete: [100] },
      { executor: delVarHistExec, now, hasStockHistory: true },
    );
    expect(delVarHist.ok).toBe(false);
    if (!delVarHist.ok) expect(delVarHist.error.code).toBe(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY);

    // Bulk delete with activated variant on draft product
    const { executor: actVarDelExec } = makeTxExecutor({
      selectQueue: [[{ id: 10, firstActivatedAt: null }], [{ id: 100, firstActivatedAt: now }]],
    });
    const actVarDel = await bulkDeleteProducts(actor, [10], { executor: actVarDelExec, now });
    expect(actVarDel.ok).toBe(false);
    if (!actVarDel.ok) {
      expect(actVarDel.error.code).toBe(CATALOG_ERROR_CODES.CANNOT_DELETE_ACTIVATED);
    }

    // Deactivate product via setProductStatus
    const { executor: deactExec } = makeTxExecutor({
      selectQueue: [
        [{ ...baseProductRow, isActive: true, firstActivatedAt: now }],
        [{ id: 1, isActive: true }],
        [baseVariantRow],
      ],
      updateReturningQueue: [[{ ...baseProductRow, isActive: false, firstActivatedAt: now }]],
    });
    expect(
      (await setProductStatus(actor, { id: 10, isActive: false }, { executor: deactExec, now })).ok,
    ).toBe(true);

    // Update with shared pricing mode
    const { executor: sharedUpdExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow]],
      updateReturningQueue: [[baseProductRow]],
    });
    expect(
      (
        await updateProduct(
          actor,
          10,
          {
            pricingMode: 'shared',
            sharedBasePrice: 25,
            sharedStrikePrice: 30,
            sharedCostPrice: 15,
            variants: [{ id: 100, basePrice: 10 }],
          },
          { executor: sharedUpdExec, now },
        )
      ).ok,
    ).toBe(true);

    // Bulk activate with missing category/inactive category
    const { executor: bulkActNoCatExec } = makeTxExecutor({
      selectQueue: [[{ ...baseProductRow, categoryId: null }], [baseVariantRow]],
    });
    expect((await bulkActivateProducts(actor, [10], { executor: bulkActNoCatExec, now })).ok).toBe(
      false,
    );
    // createProduct with per-variant optional fields and pack candidate
    const { executor: perVarExec } = makeTxExecutor({
      selectQueue: [
        [{ id: 1, isActive: true }],
        [],
        [{ id: 10, productId: 0, baseVariantId: null, baseUnitQuantity: 1 }],
      ],
      insertReturningQueue: [[{ id: 12 }], [{ id: 105 }]],
    });
    expect(
      (
        await createProduct(
          actor,
          {
            localizedName: { en: 'Pack', ar: 'حزمة' },
            localizedDescription: { en: 'D', ar: 'و' },
            localizedLongDescription: { en: 'L', ar: 'ط' },
            slug: '  ',
            categoryId: 1,
            isActive: false,
            pricingMode: 'per-variant',
            variants: [
              {
                sku: 'PACK-1',
                localizedLabel: { en: 'Pack 6', ar: 'حزمة 6' },
                basePrice: 50,
                strikePrice: 60,
                costPrice: 30,
                weightGrams: 100,
                barcode: '111',
                mediaSet: { a: 1 },
                baseVariantId: 10,
                baseUnitQuantity: 6,
                isDefault: true,
                isActive: false,
              },
            ],
          },
          { executor: perVarExec, now },
        )
      ).ok,
    ).toBe(true);

    // duplicateProduct with null slug and strike/cost prices
    const { executor: dupNullSlugExec } = makeTxExecutor({
      selectQueue: [
        [{ ...baseProductRow, slug: null }],
        [{ ...baseVariantRow, strikePrice: '20.00', costPrice: '5.00' }],
        [],
        [],
      ],
      insertReturningQueue: [[{ id: 13 }], [{ id: 106 }]],
    });
    expect((await duplicateProduct(actor, 10, { executor: dupNullSlugExec, now })).ok).toBe(true);

    // updateProduct: missing variant in variantsToDelete
    const { executor: delMissVarExec } = makeTxExecutor({
      selectQueue: [[baseProductRow], [{ id: 1, isActive: true }], [baseVariantRow]],
    });
    expect(
      (
        await updateProduct(
          actor,
          10,
          { variantsToDelete: [999] },
          { executor: delMissVarExec, now },
        )
      ).ok,
    ).toBe(false);

    // updateProduct: activate product and stamp untouched active variant firstActivatedAt
    const untouchedActiveVar = {
      ...baseVariantRow,
      id: 101,
      sku: 'PEN-2',
      isDefault: false,
      isActive: true,
      firstActivatedAt: null,
    };
    const { executor: stampExec } = makeTxExecutor({
      selectQueue: [
        [baseProductRow],
        [{ id: 1, isActive: true }],
        [baseVariantRow, untouchedActiveVar],
      ],
      updateReturningQueue: [[{ ...baseProductRow, isActive: true, firstActivatedAt: now }]],
    });
    expect(
      (await updateProduct(actor, 10, { isActive: true }, { executor: stampExec, now })).ok,
    ).toBe(true);
  });
});
