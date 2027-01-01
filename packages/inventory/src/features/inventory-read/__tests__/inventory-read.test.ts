import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryService } from '../index';

const { getAllBalances } = vi.hoisted(() => ({ getAllBalances: vi.fn() }));
vi.mock('../../inventory-queries', () => ({ getAllBalances }));

describe('InventoryService', () => {
  let service: InventoryService;
  beforeEach(() => {
    vi.clearAllMocks();
    service = new InventoryService();
  });

  it('sums available stock across warehouses', async () => {
    getAllBalances.mockResolvedValue([{ available: 2 }, { available: 3 }]);
    expect(await service.getTotalAvailableStock(1)).toBe(5);
    expect(getAllBalances).toHaveBeenCalledWith(1);
  });

  it('passes warehouse balances through and reports stock presence', async () => {
    getAllBalances.mockResolvedValue([{ available: 0 }]);
    expect(await service.getWarehouseBalances(1)).toEqual([{ available: 0 }]);
    expect(await service.isInStock(1)).toBe(false);
    getAllBalances.mockResolvedValue([{ available: 1 }]);
    expect(await service.isInStock(1)).toBe(true);
  });
});
