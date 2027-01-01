import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getLowStockCountRaw } = vi.hoisted(() => ({ getLowStockCountRaw: vi.fn() }));
vi.mock('@findeg/db/connection', () => {
  throw new Error('Metrics entry must not load default connection at import time');
});
vi.mock('@findeg/db/queries', () => ({ getLowStockCountRaw }));

import { getInventoryLowStockCount } from '../index';

describe('getInventoryLowStockCount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates lazily to getLowStockCountRaw', async () => {
    getLowStockCountRaw.mockResolvedValue(7);
    expect(await getInventoryLowStockCount()).toBe(7);
    expect(getLowStockCountRaw).toHaveBeenCalledTimes(1);
  });
});
