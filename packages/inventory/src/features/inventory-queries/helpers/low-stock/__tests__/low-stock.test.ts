import { describe, expect, it, vi } from 'vitest';
import { getLowStockCountRaw } from '../index';
import type { InventoryExecutor } from '../../../../../helpers/database';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const method of ['from', 'innerJoin', 'where', 'groupBy', 'as']) {
    obj[method] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve(result).then(ok, err);
  return obj;
}

describe('low-stock count query', () => {
  it('returns the count or zero when no row is returned', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(chain({ variantId: 'av.variantId', available: 'av.available' }))
        .mockReturnValueOnce(chain([{ count: 3 }]))
        .mockReturnValueOnce(chain({ variantId: 'av.variantId', available: 'av.available' }))
        .mockReturnValueOnce(chain([])),
    } as unknown as InventoryExecutor;

    expect(await getLowStockCountRaw(exec)).toBe(3);
    expect(await getLowStockCountRaw(exec)).toBe(0);
  });
});
