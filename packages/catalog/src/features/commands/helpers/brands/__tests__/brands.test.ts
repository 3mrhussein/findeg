import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogExecutor } from '../../../../../helpers/database';
import { CATALOG_ERROR_CODES } from '../../../constants';
import { createBrand, deleteBrand, toggleBrandStatus, updateBrand } from '../index';

const eventMocks = vi.hoisted(() => ({
  recordCatalogMutation: vi.fn(),
}));

vi.mock('../../../../events', () => ({
  recordCatalogMutation: eventMocks.recordCatalogMutation,
}));

function makeTxExecutor(config: {
  selectQueue?: unknown[][];
  insertReturning?: unknown[];
  updateReturning?: unknown[];
}) {
  let selectIdx = 0;
  const selectQueue = config.selectQueue ?? [];
  const nextRows = () => selectQueue[selectIdx++] ?? [];

  const select = vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => {
        const rows = nextRows();
        const promise = Promise.resolve(rows) as Promise<unknown[]> & {
          limit: () => Promise<unknown[]>;
          for: () => Promise<unknown[]>;
        };
        promise.limit = vi.fn(() => Promise.resolve(rows));
        promise.for = vi.fn(() => Promise.resolve(rows));
        return promise;
      }),
    })),
  }));

  const insert = vi.fn(() => ({
    values: vi.fn(() => ({
      returning: vi.fn(() => Promise.resolve(config.insertReturning ?? [])),
    })),
  }));

  const update = vi.fn(() => ({
    set: vi.fn(() => ({
      where: vi.fn(() => ({
        returning: vi.fn(() => Promise.resolve(config.updateReturning ?? [])),
      })),
    })),
  }));

  const del = vi.fn(() => ({
    where: vi.fn(() => Promise.resolve([])),
  }));

  const tx = { select, insert, update, delete: del };
  const executor = {
    transaction: vi.fn(async (cb: (t: unknown) => Promise<unknown>) => cb(tx)),
  } as unknown as CatalogExecutor;

  return { executor, del };
}

const actor = { userId: 1 };
const now = new Date('2027-01-01T00:00:00.000Z');

describe('brand commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a brand and records mutation', async () => {
    const brandRow = {
      id: 10,
      slug: 'bic',
      logoUrl: null,
      isActive: true,
      localizedName: { en: 'BIC', ar: 'بيك' },
      localizedDescription: { en: '', ar: '' },
      createdAt: now,
      updatedAt: now,
    };
    const { executor } = makeTxExecutor({ selectQueue: [[]], insertReturning: [brandRow] });
    const res = await createBrand(
      actor,
      {
        slug: ' bic ',
        nameEn: 'BIC',
        nameAr: 'بيك',
        descriptionEn: '',
        descriptionAr: '',
        logoUrl: '',
        isActive: true,
      },
      { executor, now },
    );
    expect(res).toEqual({ ok: true, data: brandRow });
    expect(eventMocks.recordCatalogMutation).toHaveBeenCalledTimes(1);
  });

  it('rejects duplicate slug on createBrand', async () => {
    const { executor } = makeTxExecutor({ selectQueue: [[{ id: 5 }]] });
    const res = await createBrand(
      actor,
      {
        slug: 'bic',
        nameEn: 'BIC',
        nameAr: 'بيك',
        descriptionEn: '',
        descriptionAr: '',
        logoUrl: '',
        isActive: true,
      },
      { executor, now },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(CATALOG_ERROR_CODES.SLUG_CONFLICT);
  });

  it('updates a brand and handles missing/invalid/conflict cases', async () => {
    const existing = {
      id: 10,
      slug: 'bic',
      logoUrl: null,
      isActive: true,
      localizedName: { en: 'BIC', ar: 'بيك' },
      localizedDescription: { en: '', ar: '' },
      createdAt: now,
      updatedAt: now,
    };
    const { executor: missExec } = makeTxExecutor({ selectQueue: [[]] });
    const miss = await updateBrand(actor, 99, { nameEn: 'X' }, { executor: missExec, now });
    expect(miss.ok).toBe(false);
    if (!miss.ok) expect(miss.error.code).toBe(CATALOG_ERROR_CODES.NOT_FOUND);

    const { executor: badSlugExec } = makeTxExecutor({ selectQueue: [[existing]] });
    const badSlug = await updateBrand(actor, 10, { slug: '   ' }, { executor: badSlugExec, now });
    expect(badSlug.ok).toBe(false);
    if (!badSlug.ok) expect(badSlug.error.code).toBe(CATALOG_ERROR_CODES.INVALID_INPUT);

    const { executor: conflictExec } = makeTxExecutor({ selectQueue: [[existing], [{ id: 11 }]] });
    const conflict = await updateBrand(
      actor,
      10,
      { slug: 'faber' },
      { executor: conflictExec, now },
    );
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe(CATALOG_ERROR_CODES.SLUG_CONFLICT);

    const updated = { ...existing, slug: 'bic-eg' };
    const { executor: okExec } = makeTxExecutor({
      selectQueue: [[existing], []],
      updateReturning: [updated],
    });
    const okRes = await updateBrand(
      actor,
      10,
      {
        slug: 'bic-eg',
        nameEn: 'BIC EG',
        nameAr: 'بيك مصر',
        descriptionEn: 'Desc',
        descriptionAr: 'وصف',
        logoUrl: 'https://img/bic.png',
        isActive: false,
      },
      { executor: okExec, now },
    );
    expect(okRes).toEqual({ ok: true, data: updated });

    const { executor: partialExec } = makeTxExecutor({
      selectQueue: [[existing]],
      updateReturning: [existing],
    });
    expect((await updateBrand(actor, 10, {}, { executor: partialExec, now })).ok).toBe(true);
    const { executor: logoClearExec } = makeTxExecutor({
      selectQueue: [[existing]],
      updateReturning: [existing],
    });
    expect(
      (
        await updateBrand(
          actor,
          10,
          { logoUrl: '', nameAr: undefined, descriptionAr: undefined },
          { executor: logoClearExec, now },
        )
      ).ok,
    ).toBe(true);
  });

  it('deletes a brand only when unused and toggles status', async () => {
    const existing = {
      id: 10,
      slug: 'bic',
      logoUrl: null,
      isActive: true,
      localizedName: { en: 'BIC', ar: 'بيك' },
      localizedDescription: { en: '', ar: '' },
      createdAt: now,
      updatedAt: now,
    };

    const { executor: inUseExec } = makeTxExecutor({ selectQueue: [[existing], [{ value: 3 }]] });
    const inUse = await deleteBrand(actor, 10, { executor: inUseExec, now });
    expect(inUse.ok).toBe(false);
    if (!inUse.ok) expect(inUse.error.code).toBe(CATALOG_ERROR_CODES.BRAND_IN_USE);

    const { executor: missDelExec } = makeTxExecutor({ selectQueue: [[]] });
    const missDel = await deleteBrand(actor, 99, { executor: missDelExec, now });
    expect(missDel.ok).toBe(false);

    const { executor: delExec, del } = makeTxExecutor({
      selectQueue: [[existing], [{ value: 0 }]],
    });
    const deleted = await deleteBrand(actor, 10, { executor: delExec, now });
    expect(deleted).toEqual({ ok: true, data: { brandId: 10 } });
    expect(del).toHaveBeenCalledTimes(1);

    const { executor: missToggleExec } = makeTxExecutor({ selectQueue: [[]] });
    const missToggle = await toggleBrandStatus(actor, 99, { executor: missToggleExec, now });
    expect(missToggle.ok).toBe(false);

    const { executor: toggleExec } = makeTxExecutor({
      selectQueue: [[existing]],
      updateReturning: [{ ...existing, isActive: false }],
    });
    const toggled = await toggleBrandStatus(actor, 10, { executor: toggleExec, now });
    expect(toggled.ok).toBe(true);
    if (toggled.ok) expect(toggled.data.isActive).toBe(false);
  });
});
