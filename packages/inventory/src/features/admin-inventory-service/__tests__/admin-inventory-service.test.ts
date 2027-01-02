import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  auditLog: { logAction: vi.fn() },
  db: {
    adjustStock: vi.fn(),
    getLowStock: vi.fn(),
    withTransaction: vi.fn(),
    warehouseRows: [] as unknown[][],
    balanceRows: [] as unknown[][],
    inserts: [] as unknown[],
  },
}));

vi.mock('drizzle-orm', () => ({
  and: (...args: unknown[]) => args,
  eq: (...args: unknown[]) => args,
}));
vi.mock('@findeg/db/schema/inventory', () => ({
  inventoryBalances: { onHand: 'balance.onHand', variantId: 'balance.variantId' },
  warehouses: { id: 'warehouse.id', isActive: 'warehouse.isActive' },
}));
vi.mock('../../../helpers/database', () => ({
  withInventoryTransaction: fixtures.db.withTransaction,
}));
vi.mock('../../inventory-queries', () => ({
  adjustStock: fixtures.db.adjustStock,
  getLowStock: fixtures.db.getLowStock,
}));

import { createAdminInventoryService } from '../index';

function scriptedTx() {
  const chain = (resolve: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const method of [
      'from',
      'where',
      'orderBy',
      'limit',
      'for',
      'values',
      'onConflictDoNothing',
    ]) {
      c[method] = (arg?: unknown) => {
        if (method === 'values') fixtures.db.inserts.push(arg);
        return c;
      };
    }
    c.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
      Promise.resolve(resolve()).then(ok, err);
    return c;
  };
  return {
    select: (shape: Record<string, unknown>) =>
      chain(() =>
        'onHand' in shape ? fixtures.db.balanceRows.shift() : fixtures.db.warehouseRows.shift(),
      ),
    insert: () => chain(() => []),
  };
}

describe('AdminInventoryService', () => {
  let service: ReturnType<typeof createAdminInventoryService>;

  beforeEach(() => {
    vi.clearAllMocks();
    fixtures.db.warehouseRows = [];
    fixtures.db.balanceRows = [];
    fixtures.db.inserts = [];
    fixtures.db.withTransaction.mockImplementation((_c: unknown, fn: (tx: unknown) => unknown) =>
      Promise.resolve().then(() => fn(scriptedTx())),
    );
    service = createAdminInventoryService(fixtures.auditLog);
  });

  describe('updateStock', () => {
    it('adjusts the active warehouse by the difference and audits old and new quantities', async () => {
      fixtures.db.warehouseRows.push([{ id: 4 }]);
      fixtures.db.balanceRows.push([{ onHand: 2 }]);
      await service.updateStock({ variantId: 7, quantity: 5 }, { userId: 42 });
      expect(fixtures.db.adjustStock).toHaveBeenCalledWith(
        7,
        4,
        { movementType: 'adjustment', quantity: 3, notes: 'Admin manual update' },
        expect.any(Object),
      );
      expect(fixtures.auditLog.logAction).toHaveBeenCalledWith(
        expect.objectContaining({
          adminUserId: 42,
          entityId: '7',
          oldValues: { onHand: 2 },
          newValues: { onHand: 5, notes: undefined },
        }),
      );
    });

    it('uses the requested warehouse when it exists and skips the adjustment when nothing changes', async () => {
      fixtures.db.warehouseRows.push([{ id: 9 }]);
      fixtures.db.balanceRows.push([{ onHand: 5 }]);
      await service.updateStock({
        variantId: 7,
        warehouseId: 9,
        quantity: 5,
        notes: 'count',
      });
      expect(fixtures.db.adjustStock).not.toHaveBeenCalled();
      expect(fixtures.db.inserts).toEqual([
        { variantId: 7, warehouseId: 9, onHand: 0, reserved: 0 },
      ]);
      expect(fixtures.auditLog.logAction).toHaveBeenCalledWith(
        expect.objectContaining({ newValues: { onHand: 5, notes: 'count' } }),
      );
    });

    it('fails when the requested warehouse does not exist', async () => {
      fixtures.db.warehouseRows.push([]);
      await expect(
        service.updateStock({ variantId: 7, warehouseId: 9, quantity: 1 }),
      ).rejects.toThrow('Warehouse #9 not found');
      expect(fixtures.db.adjustStock).not.toHaveBeenCalled();
    });

    it('fails when no active warehouse exists', async () => {
      fixtures.db.warehouseRows.push([]);
      await expect(service.updateStock({ variantId: 7, quantity: 1 })).rejects.toThrow(
        'No active warehouse found',
      );
    });
  });

  describe('bulkUpdateStock', () => {
    it('applies each update in order', async () => {
      fixtures.db.warehouseRows.push([{ id: 1 }], [{ id: 1 }]);
      fixtures.db.balanceRows.push([{ onHand: 0 }], [{ onHand: 0 }]);
      await service.bulkUpdateStock(
        [
          { variantId: 7, quantity: 1 },
          { variantId: 7, quantity: 2 },
        ],
        { userId: 42 },
      );
      expect(fixtures.auditLog.logAction).toHaveBeenCalledTimes(2);
      expect(fixtures.auditLog.logAction).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ adminUserId: 42 }),
      );
    });
  });

  describe('getLowStockAlerts', () => {
    it('delegates directly to inventory-only getLowStock without importing catalog', async () => {
      const rows = [{ variantId: 10, available: 2, balance: { variantId: 10 } }];
      fixtures.db.getLowStock.mockResolvedValue(rows);
      expect(await service.getLowStockAlerts(3)).toEqual(rows);
      expect(fixtures.db.getLowStock).toHaveBeenCalledWith(3);
    });
  });
});
