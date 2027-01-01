import { describe, expect, it, vi } from 'vitest';
import {
  count,
  countProductsByBrandId,
  create,
  deleteById,
  getAll,
  getById,
  getBySlug,
  update,
} from '../index';
import type { CatalogExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of [
    'from',
    'leftJoin',
    'where',
    'groupBy',
    'orderBy',
    'values',
    'set',
    'returning',
    'as',
  ]) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('catalog brand queries', () => {
  it('supports reads, counts, and mutations', async () => {
    const row = { id: 1, slug: 'acme', localizedName: { en: 'Acme' } };
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({ brandId: 'pc.brandId', count: 'pc.count' }))
        .mockReturnValueOnce(chain([{ brand: row, productCount: 3 }]))
        .mockReturnValueOnce(chain([row]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([row]))
        .mockReturnValueOnce(chain([{ count: 2 }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ count: 4 }])),
      insert: vi
        .fn()
        .mockReturnValueOnce(chain([row]))
        .mockReturnValueOnce(chain([])),
      update: vi
        .fn()
        .mockReturnValueOnce(chain([row]))
        .mockReturnValueOnce(chain([])),
      delete: vi.fn().mockReturnValueOnce(chain(undefined)),
    } as unknown as CatalogExecutor;

    expect(await getAll(exec)).toEqual([{ ...row, productCount: 3 }]);
    expect(await getById(1, exec)).toEqual(row);
    expect(await getById(2, exec)).toBeNull();
    expect(await getBySlug('acme', exec)).toEqual(row);
    expect(await count(exec)).toBe(2);
    expect(await count(exec)).toBe(0);
    expect(await countProductsByBrandId(1, exec)).toBe(4);
    expect(await create({ slug: 'acme', localizedName: { en: 'Acme' } }, exec)).toEqual(row);
    await expect(create({ slug: 'acme', localizedName: { en: 'Acme' } }, exec)).rejects.toThrow();
    expect(await update(1, { slug: 'acme' }, exec)).toEqual(row);
    await expect(update(2, { slug: 'acme' }, exec)).rejects.toThrow();
    await deleteById(1, exec);
  });
});
