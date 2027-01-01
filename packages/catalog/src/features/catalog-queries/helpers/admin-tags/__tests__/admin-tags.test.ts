import { describe, expect, it, vi } from 'vitest';
import {
  bulkDeleteTags,
  bulkUpdateTagStatus,
  checkTagSlugAvailableRaw,
  createTag,
  deleteTag,
  getAllTags,
  getTagById,
  getTagProductCountRaw,
  listDistinctTagGroups,
  updateTag,
} from '../index';
import type { CatalogExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ['from', 'where', 'orderBy', 'limit', 'values', 'set', 'returning']) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('admin tag queries', () => {
  it('supports tag reads, counts, slug checks, CRUD, and bulk actions', async () => {
    const tag = { id: 1, group: 'catalog', key: 'hot', slug: 'hot' };
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([{ value: 0 }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ value: 1 }]))
        .mockReturnValueOnce(chain([{ value: 3 }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([tag]))
        .mockReturnValueOnce(chain([tag]))
        .mockReturnValueOnce(chain([])),
      selectDistinct: vi.fn().mockReturnValueOnce(chain([{ group: 'catalog' }])),
      insert: vi
        .fn()
        .mockReturnValueOnce(chain([tag]))
        .mockReturnValueOnce(chain([])),
      update: vi
        .fn()
        .mockReturnValueOnce(chain([tag]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain(undefined)),
      delete: vi.fn().mockReturnValueOnce(chain(undefined)).mockReturnValueOnce(chain(undefined)),
    } as unknown as CatalogExecutor;

    expect(await checkTagSlugAvailableRaw('hot', undefined, exec)).toBe(true);
    expect(await checkTagSlugAvailableRaw('free', undefined, exec)).toBe(true);
    expect(await checkTagSlugAvailableRaw('hot', 2, exec)).toBe(false);
    expect(await getTagProductCountRaw(1, exec)).toBe(3);
    expect(await getTagProductCountRaw(2, exec)).toBe(0);
    expect(await getAllTags(exec)).toEqual([tag]);
    expect(await getTagById(1, exec)).toEqual(tag);
    expect(await getTagById(2, exec)).toBeNull();
    expect(await listDistinctTagGroups(exec)).toEqual(['catalog']);
    expect(await createTag({ group: 'catalog', key: 'hot' } as never, exec)).toEqual(tag);
    await expect(createTag({ group: 'catalog', key: 'hot' } as never, exec)).rejects.toThrow();
    expect(await updateTag(1, { key: 'hot' }, exec)).toEqual(tag);
    await expect(updateTag(2, { key: 'hot' }, exec)).rejects.toThrow();
    await deleteTag(1, exec);
    await bulkDeleteTags([], exec);
    await bulkDeleteTags([1], exec);
    await bulkUpdateTagStatus([], true, exec);
    await bulkUpdateTagStatus([1], false, exec);
  });
});
