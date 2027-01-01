import { describe, expect, it, vi } from 'vitest';
import {
  create,
  deleteById,
  getAll,
  getById,
  getByPath,
  getBySlug,
  getChildren,
  getCount,
  getDescendants,
  getProductCount,
  getProductCounts,
  getRoots,
  getTree,
  reorder,
  update,
} from '../index';
import type { CatalogExecutor, CatalogTransaction } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ['from', 'where', 'groupBy', 'orderBy', 'limit', 'values', 'set', 'returning']) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('catalog category queries', () => {
  it('supports reads, counts, descendants, and tree', async () => {
    const root = {
      id: 1,
      slug: 'root',
      path: '/1/',
      depth: 0,
      parentId: null,
      sortOrder: 0,
      isActive: true,
    };
    const child = {
      id: 2,
      slug: 'child',
      path: '/1/2/',
      depth: 1,
      parentId: 1,
      sortOrder: 1,
      isActive: true,
    };
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([root, child]))
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([root, child]))
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([child]))
        .mockReturnValueOnce(
          chain([
            { categoryId: 1, count: 3 },
            { categoryId: null, count: 1 },
          ]),
        )
        .mockReturnValueOnce(chain([root]))
        .mockReturnValueOnce(chain([root, child]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ value: 2 }]))
        .mockReturnValueOnce(chain([{ value: 5 }])),
      delete: vi.fn().mockReturnValueOnce(chain(undefined)),
    } as unknown as CatalogExecutor;

    expect(await getById(1, exec)).toEqual(root);
    expect(await getAll(exec)).toEqual([root, child]);
    expect(await getBySlug('root', exec)).toEqual(root);
    expect(await getByPath('/1/', exec)).toEqual(root);
    expect(await getTree(exec)).toEqual([root, child]);
    expect(await getRoots(exec)).toEqual([root]);
    expect(await getChildren(1, exec)).toEqual([child]);
    expect(await getProductCounts([], exec)).toEqual(new Map());
    expect(await getProductCounts([1], exec)).toEqual(new Map([[1, 3]]));
    expect(await getDescendants(1, exec)).toEqual([child]);
    expect(await getDescendants(99, exec)).toEqual([]);
    expect(await getCount(exec)).toBe(2);
    expect(await getProductCount(1, exec)).toBe(5);
    await deleteById(1, exec);
  });

  it('creates, updates with reparenting, and reorders inside a transaction', async () => {
    const parent = { id: 1, path: '/1/', depth: 0, parentId: null, sortOrder: 0, isActive: true };
    const created = { id: 2, path: '/1//1', depth: 1, parentId: 1, sortOrder: 0, isActive: true };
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
        .mockReturnValueOnce(chain([{ ...created, path: '/1//1/2/' }])) // create finalize path
        .mockReturnValueOnce(chain(undefined)) // update(parentId: 3) descendants
        .mockReturnValueOnce(chain([{ ...created, parentId: null, path: '/2/', depth: 0 }])) // update(parentId: 3) self
        .mockReturnValueOnce(chain([{ ...created, id: 2 }])) // update(parentId: 1) self
        .mockReturnValueOnce(chain(undefined)) // update(parentId: null) descendants
        .mockReturnValueOnce(chain([{ ...created, id: 2, parentId: null, path: '/2/' }])) // update(parentId: null) self
        .mockReturnValueOnce(chain([{ ...created, id: 2 }])) // create root finalize path
        .mockReturnValueOnce(chain(undefined)), // reorder
    } as unknown as CatalogTransaction;

    expect(
      await create(
        { slug: 'c', parentId: 1, translations: [{ language: 'en', name: 'C', description: 'D' }] },
        tx,
      ),
    ).toMatchObject({ path: '/1//1/2/' });
    expect(
      await update(
        2,
        {
          slug: 'c',
          parentId: 3,
          sortOrder: 3,
          isActive: false,
          translations: [{ language: 'en', name: 'C', description: 'D' }],
        },
        tx,
      ),
    ).toMatchObject({ id: 2 });
    expect(await update(2, { slug: 'c', parentId: 1 }, tx)).toMatchObject({ id: 2 });
    expect(await update(2, { slug: 'c', parentId: null }, tx)).toMatchObject({ id: 2 });
    await expect(update(99, { slug: 'x' }, tx)).rejects.toThrow('Category not found');
    expect(await create({ slug: 'root' }, tx)).toMatchObject({ id: 2 });
    await expect(create({ slug: 'bad' }, tx)).rejects.toThrow();
    await reorder([{ id: 1, sortOrder: 2 }], tx);
  });
});
