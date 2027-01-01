import { describe, expect, it, vi } from 'vitest';
import {
  createTag,
  deleteTag,
  getAllTags,
  getProductIdsByTag,
  getTagById,
  getTagsByGroup,
  getTagsForProduct,
  setProductTags,
  updateTag,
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

describe('catalog tag queries', () => {
  it('supports reads, CRUD, and setProductTags', async () => {
    const tag = { id: 1, group: 'catalog', key: 'new' };
    const tx = {
      rollback: vi.fn(),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([tag]))
        .mockReturnValueOnce(chain([tag]))
        .mockReturnValueOnce(chain([tag]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ tag }]))
        .mockReturnValueOnce(chain([{ productId: 9 }])),
      insert: vi
        .fn()
        .mockReturnValueOnce(chain([tag]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain(undefined)),
      update: vi
        .fn()
        .mockReturnValueOnce(chain([tag]))
        .mockReturnValueOnce(chain([])),
      delete: vi
        .fn()
        .mockReturnValueOnce(chain(undefined))
        .mockReturnValueOnce(chain(undefined))
        .mockReturnValueOnce(chain(undefined)),
    } as unknown as CatalogTransaction;

    expect(await getAllTags(tx)).toEqual([tag]);
    expect(await getTagsByGroup('catalog', tx)).toEqual([tag]);
    expect(await getTagById(1, tx)).toEqual(tag);
    expect(await getTagById(2, tx)).toBeNull();
    expect(await createTag({ group: 'catalog', key: 'new' } as never, tx)).toEqual(tag);
    await expect(createTag({ group: 'catalog', key: 'new' } as never, tx)).rejects.toThrow();
    expect(await updateTag(1, { key: 'new' }, tx)).toEqual(tag);
    await expect(updateTag(2, { key: 'new' }, tx)).rejects.toThrow();
    await deleteTag(1, tx);
    expect(await getTagsForProduct(9, tx)).toEqual([tag]);
    await setProductTags(9, [1], tx);
    await setProductTags(9, [], tx);
    expect(await getProductIdsByTag(1, tx)).toEqual([9]);
  });
});
