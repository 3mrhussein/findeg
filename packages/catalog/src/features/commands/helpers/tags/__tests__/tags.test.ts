import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogExecutor } from '../../../../../helpers/database';
import { CATALOG_ERROR_CODES } from '../../../constants';
import {
  bulkDeleteTags,
  bulkUpdateTagStatus,
  createTag,
  deleteTag,
  toggleTagStatus,
  updateTag,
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

  return { executor, del, update };
}

const actor = { userId: 1 };
const now = new Date('2027-01-01T00:00:00.000Z');

describe('tag commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const sampleTag = {
    id: 1,
    group: 'audience',
    key: 'kids',
    slug: 'audience-kids',
    icon: null,
    color: null,
    isActive: true,
    scope: 'catalog',
    createdAt: now,
    updatedAt: now,
  };

  it('creates, updates, toggles, and deletes tags', async () => {
    const { executor: createExec } = makeTxExecutor({
      selectQueue: [[]],
      insertReturning: [sampleTag],
    });
    const created = await createTag(
      actor,
      {
        group: 'audience',
        key: 'kids',
        slug: 'audience-kids',
        icon: '',
        color: '',
        isActive: true,
        scope: 'catalog',
      },
      { executor: createExec, now },
    );
    expect(created).toEqual({ ok: true, data: sampleTag });

    const { executor: conflictExec } = makeTxExecutor({ selectQueue: [[{ id: 2 }]] });
    const conflict = await createTag(
      actor,
      {
        group: 'audience',
        key: 'kids',
        slug: 'audience-kids',
        icon: '',
        color: '',
        isActive: true,
        scope: 'catalog',
      },
      { executor: conflictExec, now },
    );
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe(CATALOG_ERROR_CODES.SLUG_CONFLICT);

    const { executor: missUpdExec } = makeTxExecutor({ selectQueue: [[]] });
    expect(
      (await updateTag(actor, 99, { isActive: false }, { executor: missUpdExec, now })).ok,
    ).toBe(false);

    const { executor: badSlugExec } = makeTxExecutor({ selectQueue: [[sampleTag]] });
    expect((await updateTag(actor, 1, { slug: '  ' }, { executor: badSlugExec, now })).ok).toBe(
      false,
    );

    const { executor: updConflictExec } = makeTxExecutor({
      selectQueue: [[sampleTag], [{ id: 2 }]],
    });
    expect(
      (await updateTag(actor, 1, { slug: 'other' }, { executor: updConflictExec, now })).ok,
    ).toBe(false);

    const { executor: updExec } = makeTxExecutor({
      selectQueue: [[sampleTag], []],
      updateReturning: [{ ...sampleTag, isActive: false }],
    });
    const updated = await updateTag(
      actor,
      1,
      {
        group: 'grade',
        key: 'g1',
        slug: 'grade-g1',
        icon: 'star',
        color: '#fff',
        scope: 'catalog',
        isActive: false,
      },
      { executor: updExec, now },
    );
    expect(updated.ok).toBe(true);

    const { executor: emptyUpdExec } = makeTxExecutor({
      selectQueue: [[sampleTag]],
      updateReturning: [sampleTag],
    });
    expect(
      (await updateTag(actor, 1, { icon: '', color: '' }, { executor: emptyUpdExec, now })).ok,
    ).toBe(true);

    const { executor: missTogExec } = makeTxExecutor({ selectQueue: [[]] });
    expect((await toggleTagStatus(actor, 99, { executor: missTogExec, now })).ok).toBe(false);

    const { executor: togExec } = makeTxExecutor({
      selectQueue: [[sampleTag]],
      updateReturning: [{ ...sampleTag, isActive: false }],
    });
    const toggled = await toggleTagStatus(actor, 1, { executor: togExec, now });
    expect(toggled.ok).toBe(true);

    const { executor: missDelExec } = makeTxExecutor({ selectQueue: [[]] });
    expect((await deleteTag(actor, 99, { executor: missDelExec, now })).ok).toBe(false);

    const { executor: delExec, del } = makeTxExecutor({ selectQueue: [[sampleTag]] });
    const deleted = await deleteTag(actor, 1, { executor: delExec, now });
    expect(deleted).toEqual({ ok: true, data: { tagId: 1 } });
    expect(del).toHaveBeenCalledTimes(1);
  });

  it('handles bulkDeleteTags and bulkUpdateTagStatus including empty arrays', async () => {
    const { executor: emptyExec } = makeTxExecutor({});
    expect(await bulkDeleteTags(actor, [], { executor: emptyExec, now })).toEqual({
      ok: true,
      data: { count: 0 },
    });
    expect(
      await bulkUpdateTagStatus(actor, { ids: [], isActive: true }, { executor: emptyExec, now }),
    ).toEqual({
      ok: true,
      data: { count: 0 },
    });

    const { executor: bulkDelExec, del } = makeTxExecutor({
      selectQueue: [[{ id: 1 }, { id: 2 }]],
    });
    const bulkDel = await bulkDeleteTags(actor, [1, 2, 1], { executor: bulkDelExec, now });
    expect(bulkDel).toEqual({ ok: true, data: { count: 2 } });
    expect(del).toHaveBeenCalledTimes(1);

    const { executor: bulkUpdExec, update } = makeTxExecutor({});
    const bulkUpd = await bulkUpdateTagStatus(
      actor,
      { ids: [3, 4], isActive: false },
      {
        executor: bulkUpdExec,
        now,
      },
    );
    expect(bulkUpd).toEqual({ ok: true, data: { count: 2 } });
    expect(update).toHaveBeenCalledTimes(1);
  });
});
