import { describe, expect, it, vi } from 'vitest';
import { getCategoryDistributionRaw } from '../index';
import type { CatalogExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const m of ['from', 'leftJoin', 'groupBy', 'orderBy', 'limit']) {
    obj[m] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('category distribution query', () => {
  it('parses distribution rows', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(
          chain([{ categoryId: 1, localizedName: { en: 'Pens' }, slug: 'pens', productCount: 5 }]),
        ),
    } as unknown as CatalogExecutor;

    expect(await getCategoryDistributionRaw(6, exec)).toEqual([
      { categoryId: '1', localizedName: { en: 'Pens' }, slug: 'pens', productCount: 5 },
    ]);
  });
});
