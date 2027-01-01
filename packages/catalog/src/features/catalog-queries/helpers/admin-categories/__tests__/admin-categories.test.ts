import { describe, expect, it, vi } from 'vitest';
import {
  countCategories,
  createCategory,
  deleteCategory,
  getAllCategories,
  getCategoryById,
  getCategoryByPath,
  getCategoryBySlug,
  getCategoryChildren,
  getCategoryDescendants,
  getCategoryProductCount,
  getCategoryRoots,
  reorderCategories,
  updateCategory,
} from '../index';
import type { CatalogExecutor, CatalogTransaction } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ['from', 'where', 'orderBy', 'limit', 'values', 'set', 'returning']) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('admin category queries', () => {
  it('supports reads, counts, descendants, and delete', async () => {
    const root = { id: 1, path: '/1/', depth: 0, parentId: null, sortOrder: 0, isActive: true };
    const child = { id: 2, path: '/1/2/', depth: 1, parentId: 1, sortOrder: 1, isActive: true };
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([root, child]))
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([child]))
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([root, child]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([{ value: 2 }]))
        .mockReturnValueOnce(chain([{ value: 4 }])),
      delete: vi.fn().mockReturnValueOnce(chain(undefined)),
    } as unknown as CatalogExecutor;

    expect(await getCategoryById(1, exec)).toEqual(root);
    expect(await getAllCategories(exec)).toEqual([root, child]);
    expect(await getCategoryBySlug('a', exec)).toEqual(root);
    expect(await getCategoryRoots(exec)).toEqual([root]);
    expect(await getCategoryChildren(1, exec)).toEqual([child]);
    expect(await getCategoryDescendants(1, exec)).toEqual([child]);
    expect(await getCategoryDescendants(99, exec)).toEqual([]);
    expect(await getCategoryByPath('/1/', exec)).toEqual(root);
    expect(await countCategories(exec)).toBe(2);
    expect(await getCategoryProductCount(1, exec)).toBe(4);
    await deleteCategory(1, exec);
  });

  it('creates, updates with reparenting, and reorders', async () => {
    const parent = { id: 1, path: '/1/', depth: 0, parentId: null, sortOrder: 0, isActive: true };
    const created = { id: 2, path: '/1/1/', depth: 1, parentId: 1, sortOrder: 0, isActive: true };
    const tx = {
      rollback: vi.fn(),
      select: vi
        .fn()
        .mockReturnValueOnce(chain([parent])) // create with parent
        .mockReturnValueOnce(chain([created])) // update existing
        .mockReturnValueOnce(chain([parent])) // update parent lookup
        .mockReturnValueOnce(chain([created])) // update same parent
        .mockReturnValueOnce(chain([created])) // update to root (parentId: null)
        .mockReturnValueOnce(chain([])) // update missing
        .mockReturnValueOnce(chain([])), // create root missing parent
      insert: vi
        .fn()
        .mockReturnValueOnce(chain([created]))
        .mockReturnValueOnce(chain([{ ...created, parentId: null }]))
        .mockReturnValueOnce(chain([])),
      update: vi
        .fn()
        .mockReturnValueOnce(chain([{ ...created, path: '/1/1/2/' }])) // create finalize path
        .mockReturnValueOnce(chain(undefined)) // update(parentId: 3) descendants
        .mockReturnValueOnce(chain([{ ...created, id: 2 }])) // update(parentId: 3) self
        .mockReturnValueOnce(chain([{ ...created, id: 2 }])) // update(parentId: 1) self
        .mockReturnValueOnce(chain(undefined)) // update(parentId: null) descendants
        .mockReturnValueOnce(chain([{ ...created, id: 2, parentId: null, path: '/2/' }])) // update(parentId: null) self
        .mockReturnValueOnce(chain([{ ...created, id: 2 }])) // create root finalize path
        .mockReturnValueOnce(chain(undefined)), // reorder
    } as unknown as CatalogTransaction;

    expect(
      await createCategory(
        {
          slug: 'c',
          parentId: 1,
          icon: 'pen',
          sortOrder: 2,
          isActive: false,
          localizedName: { en: 'C' },
          localizedDescription: { en: 'D' },
        },
        tx,
      ),
    ).toMatchObject({ id: 2 });
    expect(
      await updateCategory(
        2,
        {
          slug: 'c',
          parentId: 3,
          icon: 'pen',
          sortOrder: 3,
          isActive: false,
          localizedName: { en: 'C' },
          localizedDescription: { en: 'D' },
        },
        tx,
      ),
    ).toMatchObject({ id: 2 });
    expect(await updateCategory(2, { slug: 'c', parentId: 1 }, tx)).toMatchObject({ id: 2 });
    expect(await updateCategory(2, { slug: 'c', parentId: null }, tx)).toMatchObject({ id: 2 });
    await expect(updateCategory(99, { slug: 'x' }, tx)).rejects.toThrow('Category not found');
    const missingFinalTx = {
      rollback: vi.fn(),
      select: vi.fn().mockReturnValueOnce(chain([created])),
      update: vi.fn().mockReturnValueOnce(chain([])),
    } as unknown as CatalogTransaction;
    await expect(updateCategory(2, { slug: 'c', parentId: 1 }, missingFinalTx)).rejects.toThrow(
      'Category not found',
    );
    expect(await createCategory({ slug: 'root', localizedName: { en: 'R' } }, tx)).toMatchObject({
      id: 2,
    });
    await expect(createCategory({ slug: 'bad', localizedName: { en: 'B' } }, tx)).rejects.toThrow();
    await reorderCategories([{ id: 1, sortOrder: 1 }], tx);
  });
});
