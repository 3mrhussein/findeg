import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogExecutor } from '../../../../../helpers/database';
import { CATALOG_ERROR_CODES } from '../../../constants';
import {
  createCategory,
  deleteCategory,
  moveCategoryDown,
  moveCategoryUp,
  reorderCategories,
  updateCategory,
} from '../index';

const eventMocks = vi.hoisted(() => ({
  recordCatalogMutation: vi.fn(),
}));

vi.mock('../../../../events', () => ({
  recordCatalogMutation: eventMocks.recordCatalogMutation,
}));

function makeTxExecutor(config: {
  selectQueue?: unknown[][];
  insertReturning?: unknown[];
  updateReturningQueue?: unknown[][];
}) {
  let selectIdx = 0;
  let updateIdx = 0;
  const selectQueue = config.selectQueue ?? [];
  const updateReturningQueue = config.updateReturningQueue ?? [];
  const nextRows = () => selectQueue[selectIdx++] ?? [];

  const select = vi.fn(() => ({
    from: vi.fn(() => ({
      where: vi.fn(() => {
        const rows = nextRows();
        const promise = Promise.resolve(rows) as Promise<unknown[]> & {
          limit: () => Promise<unknown[]>;
          for: () => Promise<unknown[]>;
          orderBy: () => Promise<unknown[]>;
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
    values: vi.fn(() => ({
      returning: vi.fn(() => Promise.resolve(config.insertReturning ?? [])),
    })),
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

  return { executor, update, del };
}

const actor = { userId: 1 };
const now = new Date('2027-01-01T00:00:00.000Z');

describe('category commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const baseCategory = {
    id: 1,
    slug: 'pens',
    parentId: null,
    path: '/1/',
    depth: 0,
    icon: null,
    sortOrder: 0,
    isActive: true,
    localizedName: { en: 'Pens', ar: 'أقلام' },
    localizedDescription: { en: 'All pens', ar: 'كل الأقلام' },
    createdAt: now,
    updatedAt: now,
  };

  it('creates an active category, validates activation gate, and detects slug conflicts', async () => {
    const blocked = await createCategory(
      actor,
      { slug: 'pens', localizedName: { en: 'Pens' }, isActive: true },
      { executor: makeTxExecutor({}).executor, now },
    );
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED);

    const { executor: badSlug } = makeTxExecutor({});
    const missingSlug = await createCategory(actor, { slug: '  ' }, { executor: badSlug, now });
    expect(missingSlug.ok).toBe(false);

    const { executor: conflictExec } = makeTxExecutor({ selectQueue: [[{ id: 2 }]] });
    const conflict = await createCategory(
      actor,
      {
        slug: 'pens',
        translations: [
          { language: 'en', name: 'Pens', description: 'All pens' },
          { language: 'ar', name: 'أقلام', description: 'كل الأقلام' },
        ],
      },
      { executor: conflictExec, now },
    );
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe(CATALOG_ERROR_CODES.SLUG_CONFLICT);

    const { executor: okExec } = makeTxExecutor({
      selectQueue: [[]],
      insertReturning: [{ ...baseCategory, path: '/' }],
      updateReturningQueue: [[baseCategory]],
    });
    const created = await createCategory(
      actor,
      {
        slug: 'pens',
        localizedName: { en: 'Pens', ar: 'أقلام' },
        localizedDescription: { en: 'All pens', ar: 'كل الأقلام' },
        isActive: true,
      },
      { executor: okExec, now },
    );
    expect(created).toEqual({ ok: true, data: baseCategory });
    expect(eventMocks.recordCatalogMutation).toHaveBeenCalledTimes(1);

    // Create child category & missing parent category
    const { executor: missParentExec } = makeTxExecutor({ selectQueue: [[], []] });
    expect(
      (
        await createCategory(
          actor,
          { slug: 'sub', parentId: 999, isActive: false },
          { executor: missParentExec, now },
        )
      ).ok,
    ).toBe(false);

    const childCat = {
      ...baseCategory,
      id: 2,
      slug: 'gel-pens',
      parentId: 1,
      path: '/1/2/',
      depth: 1,
    };
    const { executor: childExec } = makeTxExecutor({
      selectQueue: [[], [baseCategory]],
      insertReturning: [{ ...childCat, path: '/1/' }],
      updateReturningQueue: [[childCat]],
    });
    expect(
      (
        await createCategory(
          actor,
          { slug: 'gel-pens', parentId: 1, isActive: false },
          { executor: childExec, now },
        )
      ).ok,
    ).toBe(true);
  });

  it('updates and deletes categories with children guard', async () => {
    const { executor: missExec } = makeTxExecutor({ selectQueue: [[]] });
    const miss = await updateCategory(actor, 99, { sortOrder: 2 }, { executor: missExec, now });
    expect(miss.ok).toBe(false);

    const { executor: badUpdSlug } = makeTxExecutor({ selectQueue: [[baseCategory]] });
    expect((await updateCategory(actor, 1, { slug: '  ' }, { executor: badUpdSlug, now })).ok).toBe(
      false,
    );

    const { executor: updConflict } = makeTxExecutor({
      selectQueue: [[baseCategory], [{ id: 2 }]],
    });
    expect(
      (await updateCategory(actor, 1, { slug: 'other' }, { executor: updConflict, now })).ok,
    ).toBe(false);

    const { executor: updGate } = makeTxExecutor({ selectQueue: [[baseCategory]] });
    expect(
      (
        await updateCategory(
          actor,
          1,
          { localizedName: { en: 'Pens', ar: '' }, isActive: true },
          { executor: updGate, now },
        )
      ).ok,
    ).toBe(false);

    const { executor: updExec } = makeTxExecutor({
      selectQueue: [[baseCategory], [], [{ ...baseCategory, id: 99, path: '/99/', depth: 0 }]],
      updateReturningQueue: [[{ ...baseCategory, sortOrder: 2 }]],
    });
    const updated = await updateCategory(
      actor,
      1,
      {
        slug: 'pens-2',
        icon: 'pen',
        sortOrder: 2,
        parentId: 99,
        translations: [
          { language: 'en', name: 'Pens 2', description: 'D' },
          { language: 'ar', name: 'أقلام 2', description: 'و' },
        ],
      },
      { executor: updExec, now },
    );
    expect(updated.ok).toBe(true);

    const { executor: updParentMiss } = makeTxExecutor({
      selectQueue: [[baseCategory], []],
    });
    expect(
      (await updateCategory(actor, 1, { parentId: 999 }, { executor: updParentMiss, now })).ok,
    ).toBe(false);

    const { executor: missDelExec } = makeTxExecutor({ selectQueue: [[]] });
    expect((await deleteCategory(actor, 99, { executor: missDelExec, now })).ok).toBe(false);

    const { executor: hasChildExec } = makeTxExecutor({
      selectQueue: [[baseCategory], [{ value: 2 }]],
    });
    const blockedDel = await deleteCategory(actor, 1, { executor: hasChildExec, now });
    expect(blockedDel.ok).toBe(false);
    if (!blockedDel.ok) {
      expect(blockedDel.error.code).toBe(CATALOG_ERROR_CODES.CATEGORY_HAS_CHILDREN);
    }

    const { executor: delExec, del } = makeTxExecutor({
      selectQueue: [[baseCategory], [{ value: 0 }]],
    });
    const deleted = await deleteCategory(actor, 1, { executor: delExec, now });
    expect(deleted).toEqual({ ok: true, data: { categoryId: 1 } });
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('reorders and moves categories up/down', async () => {
    const { executor: reorderExec, update } = makeTxExecutor({});
    const reordered = await reorderCategories(
      actor,
      [
        { id: 1, sortOrder: 0 },
        { id: 2, sortOrder: 1 },
      ],
      { executor: reorderExec, now },
    );
    expect(reordered).toEqual({ ok: true, data: { count: 2 } });
    expect(update).toHaveBeenCalledTimes(2);

    const siblings = [
      { ...baseCategory, id: 1, sortOrder: 0 },
      { ...baseCategory, id: 2, sortOrder: 1 },
    ];
    const { executor: upExec } = makeTxExecutor({
      selectQueue: [siblings[1] ? [siblings[1]] : [], siblings],
    });
    const movedUp = await moveCategoryUp(actor, 2, { executor: upExec, now });
    expect(movedUp).toEqual({ ok: true, data: { moved: true } });

    const { executor: downExec } = makeTxExecutor({
      selectQueue: [[siblings[1]], siblings],
    });
    const atBottom = await moveCategoryDown(actor, 2, { executor: downExec, now });
    expect(atBottom).toEqual({ ok: true, data: { moved: false } });

    const { executor: downSwapExec } = makeTxExecutor({
      selectQueue: [[siblings[0]], siblings],
    });
    expect(await moveCategoryDown(actor, 1, { executor: downSwapExec, now })).toEqual({
      ok: true,
      data: { moved: true },
    });

    const { executor: upTopExec } = makeTxExecutor({
      selectQueue: [[siblings[0]], siblings],
    });
    expect(await moveCategoryUp(actor, 1, { executor: upTopExec, now })).toEqual({
      ok: true,
      data: { moved: false },
    });

    const { executor: moveMissExec } = makeTxExecutor({ selectQueue: [[]] });
    expect((await moveCategoryUp(actor, 99, { executor: moveMissExec, now })).ok).toBe(false);

    const { executor: emptyReorderExec } = makeTxExecutor({});
    expect(await reorderCategories(actor, [], { executor: emptyReorderExec, now })).toEqual({
      ok: true,
      data: { count: 0 },
    });
  });
});
