import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogExecutor } from '../../../../../helpers/database';
import { CATALOG_ERROR_CODES } from '../../../constants';
import {
  deactivateVariant,
  generateVariants,
  rebuildVariantKeys,
  upsertVariantImages,
} from '../index';

const eventMocks = vi.hoisted(() => ({
  recordCatalogMutation: vi.fn(),
  refreshSearchForProduct: vi.fn(),
}));

vi.mock('../../../../events', () => ({
  recordCatalogMutation: eventMocks.recordCatalogMutation,
}));

vi.mock('../../../../search', () => ({
  refreshSearchForProduct: eventMocks.refreshSearchForProduct,
}));

function makeTxExecutor(config: { selectQueue?: unknown[][]; insertReturningQueue?: unknown[][] }) {
  let selectIdx = 0;
  let insertIdx = 0;
  const selectQueue = config.selectQueue ?? [];
  const insertReturningQueue = config.insertReturningQueue ?? [];
  const nextRows = () => selectQueue[selectIdx++] ?? [];

  const select = vi.fn(() => ({
    from: vi.fn(() => {
      const makeWhere = () =>
        vi.fn(() => {
          const rows = nextRows();
          const promise = Promise.resolve(rows) as Promise<unknown[]> & {
            limit: () => Promise<unknown[]>;
            for: () => Promise<unknown[]>;
            orderBy: () => { for: () => Promise<unknown[]> };
          };
          promise.limit = vi.fn(() => Promise.resolve(rows));
          promise.for = vi.fn(() => Promise.resolve(rows));
          promise.orderBy = vi.fn(() => ({ for: vi.fn(() => Promise.resolve(rows)) }));
          return promise;
        });
      const node = {
        where: makeWhere(),
        innerJoin: vi.fn(() => node),
      };
      return node;
    }),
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
      where: vi.fn(() => Promise.resolve([])),
    })),
  }));

  const del = vi.fn(() => ({
    where: vi.fn(() => Promise.resolve([])),
  }));

  const tx = { select, insert, update, delete: del };
  const executor = {
    transaction: vi.fn(async (cb: (t: unknown) => Promise<unknown>) => cb(tx)),
  } as unknown as CatalogExecutor;

  return { executor, update, del, insert };
}

const actor = { userId: 1 };
const now = new Date('2027-01-01T00:00:00.000Z');

describe('variant commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const activeProduct = {
    id: 10,
    slug: 'pen',
    taxCategory: 'standard',
    categoryId: 1,
    isActive: true,
    localizedName: { en: 'Pen', ar: 'قلم' },
    localizedDescription: { en: 'Desc', ar: 'وصف' },
    localizedLongDescription: {},
  };

  it('deactivates a non-default variant and blocks deactivating the default variant of an active product', async () => {
    const defaultVar = {
      id: 1,
      productId: 10,
      isDefault: true,
      isActive: true,
      localizedLabel: { en: 'Default', ar: 'افتراضي' },
    };
    const extraVar = {
      id: 2,
      productId: 10,
      isDefault: false,
      isActive: true,
      localizedLabel: { en: 'Blue', ar: 'أزرق' },
    };

    const { executor: missExec } = makeTxExecutor({ selectQueue: [[]] });
    const miss = await deactivateVariant(actor, 99, { executor: missExec, now });
    expect(miss.ok).toBe(false);

    const { executor: vanishedExec } = makeTxExecutor({
      selectQueue: [[{ productId: 10 }], [activeProduct], []],
    });
    const vanished = await deactivateVariant(actor, 99, { executor: vanishedExec, now });
    expect(vanished.ok).toBe(false);

    const { executor: blockedExec } = makeTxExecutor({
      selectQueue: [[defaultVar], [activeProduct], [defaultVar, extraVar], [{ isActive: true }]],
    });
    const blocked = await deactivateVariant(actor, 1, { executor: blockedExec, now });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED);

    const { executor: okExec, update } = makeTxExecutor({
      selectQueue: [[extraVar], [activeProduct], [defaultVar, extraVar], [{ isActive: true }]],
    });
    const okRes = await deactivateVariant(actor, 2, { executor: okExec, now });
    expect(okRes).toEqual({ ok: true, data: { variantId: 2, productId: 10 } });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('generates variants, rebuilds variant keys, and upserts images', async () => {
    const { executor: genMissExec } = makeTxExecutor({ selectQueue: [[]] });
    expect(
      (
        await generateVariants(
          actor,
          { productId: 99, dimensions: [], defaults: { basePrice: 1 } },
          { executor: genMissExec, now },
        )
      ).ok,
    ).toBe(false);

    const { executor: genExec } = makeTxExecutor({
      selectQueue: [[activeProduct], [{ id: 100 }]],
      insertReturningQueue: [[{ id: 201 }]],
    });
    const generated = await generateVariants(
      actor,
      {
        productId: 10,
        dimensions: [
          {
            attributeKey: 'color',
            label: { en: 'Color', ar: 'اللون' },
            options: ['Blue'],
            isVariantDefining: true,
          },
        ],
        defaults: { basePrice: 12, strikePrice: 15, costPrice: 8, isActive: false },
      },
      { executor: genExec, now },
    );
    expect(generated).toEqual({ ok: true, data: { variantIds: [201] } });
    expect(eventMocks.refreshSearchForProduct).toHaveBeenCalledWith(10, expect.anything());

    const { executor: genBadAttrExec } = makeTxExecutor({
      selectQueue: [[activeProduct], [{ id: 101, dataType: 'number' }]],
      insertReturningQueue: [[{ id: 204 }]],
    });
    const genBadAttr = await generateVariants(
      actor,
      {
        productId: 10,
        dimensions: [
          {
            attributeKey: 'tip_size_mm',
            label: { en: 'Tip', ar: 'السن' },
            options: ['invalid'],
            isVariantDefining: true,
          },
        ],
        defaults: { basePrice: 12 },
      },
      { executor: genBadAttrExec, now },
    );
    expect(genBadAttr.ok).toBe(false);

    const { executor: rebuildMissExec } = makeTxExecutor({ selectQueue: [[]] });
    expect((await rebuildVariantKeys(actor, 99, { executor: rebuildMissExec, now })).ok).toBe(
      false,
    );

    const { executor: rebuildExec, update } = makeTxExecutor({
      selectQueue: [
        [{ id: 10 }],
        [
          { variantId: 201, key: 'color', valueText: 'Blue' },
          { variantId: 201, key: 'size', valueText: 'L' },
        ],
      ],
    });
    const rebuilt = await rebuildVariantKeys(actor, 10, { executor: rebuildExec, now });
    expect(rebuilt).toEqual({ ok: true, data: { updatedCount: 1 } });
    expect(update).toHaveBeenCalledTimes(1);

    const { executor: imgMissExec } = makeTxExecutor({ selectQueue: [[]] });
    expect(
      (
        await upsertVariantImages(
          actor,
          { variantId: 99, images: [] },
          { executor: imgMissExec, now },
        )
      ).ok,
    ).toBe(false);

    const {
      executor: imgExec,
      del,
      insert,
    } = makeTxExecutor({
      selectQueue: [[{ id: 201, productId: 10 }]],
    });
    const imgs = await upsertVariantImages(
      actor,
      { variantId: 201, images: [{ url: 'https://img/a.png', displayOrder: 0 }] },
      { executor: imgExec, now },
    );
    expect(imgs).toEqual({ ok: true, data: { variantId: 201, productId: 10 } });
    expect(del).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledTimes(1);

    // Extra branch coverage: inactive product deactivateVariant & empty images upsert
    const inactiveProd = { ...activeProduct, isActive: false };
    const { executor: inactiveDeactExec } = makeTxExecutor({
      selectQueue: [
        [{ productId: 10 }],
        [inactiveProd],
        [{ id: 2, productId: 10, isDefault: true, isActive: true, localizedLabel: { en: 'D' } }],
      ],
    });
    expect((await deactivateVariant(actor, 2, { executor: inactiveDeactExec, now })).ok).toBe(true);

    const { executor: emptyImgExec } = makeTxExecutor({
      selectQueue: [[{ id: 201, productId: 10 }]],
    });
    expect(
      (
        await upsertVariantImages(
          actor,
          { variantId: 201, images: [] },
          { executor: emptyImgExec, now },
        )
      ).ok,
    ).toBe(true);

    const { executor: genFullExec } = makeTxExecutor({
      selectQueue: [[activeProduct]],
      insertReturningQueue: [[{ id: 202 }]],
    });
    expect(
      (
        await generateVariants(
          actor,
          {
            productId: 10,
            dimensions: [],
            defaults: {
              sku: 'CUSTOM',
              basePrice: 10,
              isDefault: true,
              weightGrams: 50,
              barcode: '123',
            },
          },
          { executor: genFullExec, now },
        )
      ).ok,
    ).toBe(true);

    // Deactivate variant on active product
    const { executor: noCatDeactExec } = makeTxExecutor({
      selectQueue: [
        [{ id: 2, productId: 10, isDefault: false, isActive: true, localizedLabel: { en: 'B' } }],
        [activeProduct],
        [
          {
            id: 1,
            productId: 10,
            isDefault: true,
            isActive: true,
            localizedLabel: { en: 'A', ar: 'أ' },
          },
          {
            id: 2,
            productId: 10,
            isDefault: false,
            isActive: true,
            localizedLabel: { en: 'B', ar: 'ب' },
          },
        ],
        [{ isActive: true }],
      ],
    });
    expect((await deactivateVariant(actor, 2, { executor: noCatDeactExec, now })).ok).toBe(true);

    // Generate variants on inactive product with minimal defaults
    const { executor: genInactiveExec } = makeTxExecutor({
      selectQueue: [[{ ...activeProduct, isActive: false }], []],
      insertReturningQueue: [[{ id: 203 }]],
    });
    expect(
      (
        await generateVariants(
          actor,
          {
            productId: 10,
            dimensions: [
              {
                attributeKey: 'color',
                label: { en: 'Color', ar: 'اللون' },
                options: ['Red'],
                isVariantDefining: true,
              },
            ],
            defaults: {},
          },
          { executor: genInactiveExec, now },
        )
      ).ok,
    ).toBe(true);
  });
});
