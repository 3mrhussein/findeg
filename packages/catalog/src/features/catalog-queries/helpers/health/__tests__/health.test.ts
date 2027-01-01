import { describe, expect, it, vi } from 'vitest';
import { getCatalogHealthRaw } from '../index';
import type { CatalogExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ['from', 'innerJoin', 'where']) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('catalog health query', () => {
  it('builds typed exists/notExists queries and parses counts', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({})) // hasPositivePrice subquery
        .mockReturnValueOnce(chain({})) // hasImages subquery
        .mockReturnValueOnce(chain([{ total: 10, missingCategory: 2, draftProducts: 1 }]))
        .mockReturnValueOnce(chain([{ count: 3 }]))
        .mockReturnValueOnce(chain([{ count: 4 }]))
        .mockReturnValueOnce(chain([{ count: 5 }]))
        .mockReturnValueOnce(chain([{ count: 6 }]))
        .mockReturnValueOnce(chain([{ count: 7 }])),
    } as unknown as CatalogExecutor;

    expect(await getCatalogHealthRaw(exec)).toEqual({
      totalProducts: 10,
      missingCategory: 2,
      missingImages: 4,
      missingPrice: 3,
      draftProducts: 1,
      fullyComplete: 5,
      totalCategories: 6,
      totalBrands: 7,
    });

    const emptyExec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({}))
        .mockReturnValueOnce(chain({}))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([])),
    } as unknown as CatalogExecutor;

    expect(await getCatalogHealthRaw(emptyExec)).toEqual({
      totalProducts: 0,
      missingCategory: 0,
      missingImages: 0,
      missingPrice: 0,
      draftProducts: 0,
      fullyComplete: 0,
      totalCategories: 0,
      totalBrands: 0,
    });
  });
});
