import { describe, expect, it, vi } from 'vitest';

const { getLowStockCountRaw } = vi.hoisted(() => ({ getLowStockCountRaw: vi.fn() }));

vi.mock('../../inventory-queries', () => ({ getLowStockCountRaw }));

import { getInventoryLowStockCount } from '../index';

describe('getInventoryLowStockCount', () => {
  it('lazily delegates to getLowStockCountRaw', async () => {
    getLowStockCountRaw.mockResolvedValue(4);

    await expect(getInventoryLowStockCount()).resolves.toBe(4);
    expect(getLowStockCountRaw).toHaveBeenCalledTimes(1);
  });
});
