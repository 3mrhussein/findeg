import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogExecutor } from '../../../../../helpers/database';
import { CATALOG_ERROR_CODES } from '../../../constants';
import { createCollection, deleteCollection, reorderCollections, updateCollection } from '../index';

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
    values: vi.fn(() => {
      const promise = Promise.resolve([]) as unknown as Promise<unknown[]> & {
        returning: () => Promise<unknown[]>;
      };
      promise.returning = vi.fn(() => Promise.resolve(config.insertReturning ?? []));
      return promise;
    }),
  }));

  const update = vi.fn(() => ({
    set: vi.fn(() => ({
      where: vi.fn(() => {
        const promise = Promise.resolve([]) as unknown as Promise<unknown[]> & {
          returning: () => Promise<unknown[]>;
        };
        promise.returning = vi.fn(() => Promise.resolve(config.updateReturning ?? []));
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

  return { executor, insert, update, del };
}

const actor = { userId: 1 };
const now = new Date('2027-01-01T00:00:00.000Z');

describe('collection commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a collection with tags and rejects slug conflict', async () => {
    const row = {
      id: 1,
      slug: 'back-to-school',
      localizedTitle: { en: 'Back to School', ar: 'العودة للمدرسة' },
      localizedSubtitle: null,
      heroImageUrl: null,
      sortOrder: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    const { executor, insert } = makeTxExecutor({ selectQueue: [[]], insertReturning: [row] });
    const created = await createCollection(
      actor,
      {
        slug: 'back-to-school',
        localizedTitle: { en: 'Back to School', ar: 'العودة للمدرسة' },
        tagIds: [1, 2, 1],
        sortOrder: 0,
        isActive: true,
      },
      { executor, now },
    );
    expect(created).toEqual({ ok: true, data: row });
    expect(insert).toHaveBeenCalledTimes(2);

    const { executor: conflictExec } = makeTxExecutor({ selectQueue: [[{ id: 2 }]] });
    const conflict = await createCollection(
      actor,
      {
        slug: 'back-to-school',
        localizedTitle: { en: 'Back to School', ar: 'العودة للمدرسة' },
        tagIds: [],
        sortOrder: 0,
        isActive: true,
      },
      { executor: conflictExec, now },
    );
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe(CATALOG_ERROR_CODES.SLUG_CONFLICT);
  });

  it('updates, deletes, and reorders collections', async () => {
    const row = {
      id: 1,
      slug: 'back-to-school',
      localizedTitle: { en: 'Back to School', ar: 'العودة للمدرسة' },
      localizedSubtitle: null,
      heroImageUrl: null,
      sortOrder: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    const { executor: missExec } = makeTxExecutor({ selectQueue: [[]] });
    const miss = await updateCollection(actor, 99, { sortOrder: 2 }, { executor: missExec, now });
    expect(miss.ok).toBe(false);

    const { executor: badSlugExec } = makeTxExecutor({ selectQueue: [[row]] });
    expect(
      (await updateCollection(actor, 1, { slug: '  ' }, { executor: badSlugExec, now })).ok,
    ).toBe(false);

    const { executor: updConflictExec } = makeTxExecutor({ selectQueue: [[row], [{ id: 2 }]] });
    expect(
      (await updateCollection(actor, 1, { slug: 'other' }, { executor: updConflictExec, now })).ok,
    ).toBe(false);

    const { executor: okExec, del } = makeTxExecutor({
      selectQueue: [[row], []],
      updateReturning: [{ ...row, sortOrder: 2 }],
    });
    const updated = await updateCollection(
      actor,
      1,
      {
        slug: 'bts-2',
        localizedTitle: { en: 'BTS 2', ar: 'مدرسة 2' },
        localizedSubtitle: { en: 'Sub', ar: 'فرعي' },
        heroImageUrl: 'https://img/hero.png',
        isActive: false,
        sortOrder: 2,
        tagIds: [3],
      },
      { executor: okExec, now },
    );
    expect(updated.ok).toBe(true);
    expect(del).toHaveBeenCalledTimes(1);

    const { executor: missDelExec } = makeTxExecutor({ selectQueue: [[]] });
    expect((await deleteCollection(actor, 99, { executor: missDelExec, now })).ok).toBe(false);

    const { executor: delExec } = makeTxExecutor({ selectQueue: [[row]] });
    const deleted = await deleteCollection(actor, 1, { executor: delExec, now });
    expect(deleted).toEqual({ ok: true, data: { collectionId: 1 } });

    const { executor: emptyReorderExec } = makeTxExecutor({});
    expect(await reorderCollections(actor, [], { executor: emptyReorderExec, now })).toEqual({
      ok: true,
      data: { count: 0 },
    });

    const { executor: noTagUpdateExec } = makeTxExecutor({
      selectQueue: [[row]],
      updateReturning: [row],
    });
    expect(
      (await updateCollection(actor, 1, { heroImageUrl: '' }, { executor: noTagUpdateExec, now }))
        .ok,
    ).toBe(true);

    const { executor: reorderExec, update } = makeTxExecutor({});
    const reordered = await reorderCollections(
      actor,
      [
        { id: 1, sortOrder: 0 },
        { id: 2, sortOrder: 1 },
      ],
      { executor: reorderExec, now },
    );
    expect(reordered).toEqual({ ok: true, data: { count: 2 } });
    expect(update).toHaveBeenCalledTimes(2);
  });
});
