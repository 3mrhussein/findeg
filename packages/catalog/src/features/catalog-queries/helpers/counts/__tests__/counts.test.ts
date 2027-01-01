import { describe, expect, it, vi } from 'vitest';
import { getBrandCountRaw, getCategoryCountRaw, getProductCountRaw } from '../index';
import type { CatalogExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  obj.from = vi.fn().mockReturnValue(obj);
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('catalog count queries', () => {
  it('returns counts or zero when empty', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain([{ count: 10 }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ count: 4 }]))
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([{ count: 2 }]))
        .mockReturnValueOnce(chain([])),
    } as unknown as CatalogExecutor;

    expect(await getProductCountRaw(exec)).toBe(10);
    expect(await getProductCountRaw(exec)).toBe(0);
    expect(await getCategoryCountRaw(exec)).toBe(4);
    expect(await getCategoryCountRaw(exec)).toBe(0);
    expect(await getBrandCountRaw(exec)).toBe(2);
    expect(await getBrandCountRaw(exec)).toBe(0);
  });
});
