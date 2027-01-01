import { describe, expect, it, vi } from 'vitest';
import {
  checkCollectionSlugAvailable,
  createCollection,
  deleteCollection,
  getCollectionByIdWithTags,
  getCollectionBySlug,
  getCollectionsAll,
  setCollectionTags,
  updateCollection,
  updateCollectionSortOrders,
} from '../index';
import type { CatalogTransaction } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of [
    'from',
    'innerJoin',
    'where',
    'orderBy',
    'limit',
    'values',
    'set',
    'returning',
  ]) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('admin collection queries', () => {
  it('supports reads, CRUD, sort orders, tags, and slug checks', async () => {
    const col = { id: 1, slug: 'bts', isActive: true };
    const tag = { id: 5, key: 'featured' };
    const tx = {
      rollback: vi.fn(),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([{ tag }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([{ tag }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ id: 1 }])),
      insert: vi
        .fn()
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain(undefined)),
      update: vi
        .fn()
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain(undefined)),
      delete: vi
        .fn()
        .mockReturnValueOnce(chain(undefined))
        .mockReturnValueOnce(chain(undefined))
        .mockReturnValueOnce(chain(undefined)),
    } as unknown as CatalogTransaction;

    expect(await getCollectionsAll(undefined, tx)).toEqual([col]);
    expect(await getCollectionsAll({ includeInactive: true }, tx)).toEqual([col]);
    expect(await getCollectionByIdWithTags(99, tx)).toBeNull();
    expect(await getCollectionByIdWithTags(1, tx)).toEqual({ ...col, tags: [tag] });
    expect(await getCollectionBySlug('none', tx)).toBeNull();
    expect(await getCollectionBySlug('bts', tx)).toEqual({ ...col, tags: [tag] });
    expect(await createCollection({ slug: 'bts' }, tx)).toEqual(col);
    await expect(createCollection({ slug: 'bts' }, tx)).rejects.toThrow();
    expect(await updateCollection(1, { slug: 'bts' }, tx)).toEqual(col);
    await expect(updateCollection(2, { slug: 'bts' }, tx)).rejects.toThrow();
    await deleteCollection(1, tx);
    await setCollectionTags(1, [5], tx);
    await setCollectionTags(1, [], tx);
    await updateCollectionSortOrders([{ id: 1, sortOrder: 2 }], tx);
    expect(await checkCollectionSlugAvailable('free', undefined, tx)).toBe(true);
    expect(await checkCollectionSlugAvailable('bts', 1, tx)).toBe(true);
  });
});
