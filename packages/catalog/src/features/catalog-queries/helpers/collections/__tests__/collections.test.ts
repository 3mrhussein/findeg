import { describe, expect, it, vi } from 'vitest';
import {
  createCollection,
  deleteCollection,
  getAllCollections,
  getCollectionById,
  getCollectionBySlug,
  getCollectionBySlugWithTags,
  getCollectionTagIds,
  getCollectionWithTags,
  setCollectionTags,
  updateCollection,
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

describe('catalog collection queries', () => {
  it('supports reads, tag joins, CRUD, and setCollectionTags', async () => {
    const col = { id: 1, slug: 'bts', isActive: true };
    const tag = { id: 5, key: 'featured' };
    const tx = {
      rollback: vi.fn(),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([{ tag }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([{ tag }]))
        .mockReturnValueOnce(chain([{ tagId: 5 }])),
      insert: vi
        .fn()
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain(undefined)),
      update: vi
        .fn()
        .mockReturnValueOnce(chain([col]))
        .mockReturnValueOnce(chain([])),
      delete: vi
        .fn()
        .mockReturnValueOnce(chain(undefined))
        .mockReturnValueOnce(chain(undefined))
        .mockReturnValueOnce(chain(undefined)),
    } as unknown as CatalogTransaction;

    expect(await getAllCollections(undefined, tx)).toEqual([col]);
    expect(await getAllCollections({ includeInactive: true }, tx)).toEqual([col]);
    expect(await getCollectionById(1, tx)).toEqual(col);
    expect(await getCollectionById(2, tx)).toBeNull();
    expect(await getCollectionBySlug('bts', tx)).toEqual(col);
    expect(await getCollectionBySlug('none', tx)).toBeNull();
    expect(await getCollectionWithTags(99, tx)).toBeNull();
    expect(await getCollectionWithTags(1, tx)).toEqual({ ...col, tags: [tag] });
    expect(await getCollectionBySlugWithTags('none', tx)).toBeNull();
    expect(await getCollectionBySlugWithTags('bts', tx)).toEqual({ ...col, tags: [tag] });
    expect(await createCollection({ slug: 'bts' }, tx)).toEqual(col);
    await expect(createCollection({ slug: 'bts' }, tx)).rejects.toThrow();
    expect(await updateCollection(1, { slug: 'bts' }, tx)).toEqual(col);
    await expect(updateCollection(2, { slug: 'bts' }, tx)).rejects.toThrow();
    await deleteCollection(1, tx);
    await setCollectionTags(1, [5], tx);
    await setCollectionTags(1, [], tx);
    expect(await getCollectionTagIds(1, tx)).toEqual([5]);
  });
});
