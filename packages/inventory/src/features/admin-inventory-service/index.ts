import type { LowStockResult } from '../inventory-ports/types';
import type { InventoryUpdate } from '../inventory-update';
import type { IAdminInventoryService, InventoryActor, InventoryAuditPort } from './types';
import { inventoryBalances, warehouses } from '@findeg/db/schema/inventory';
import { and, eq } from 'drizzle-orm';
import { withInventoryTransaction } from '../../helpers/database';
import { adjustStock, getLowStock } from '../inventory-queries';

/**
 * Admin Inventory Service
 *
 * Manages variant stock levels using Inventory-owned tables only (zero `@findeg/catalog` imports).
 * Variant existence is enforced by the cross-schema `ON DELETE RESTRICT` FK on `inventory_balances.variant_id`.
 * Logs all stock changes to the injected audit port.
 */
export class AdminInventoryService implements IAdminInventoryService {
  constructor(private auditLogService: InventoryAuditPort) {}

  async updateStock(update: InventoryUpdate, actor?: InventoryActor): Promise<void> {
    let oldQty = 0;
    await withInventoryTransaction(undefined, async (tx) => {
      let warehouseId = update.warehouseId ? update.warehouseId : undefined;
      if (!warehouseId) {
        const activeWarehouses = await tx
          .select({ id: warehouses.id })
          .from(warehouses)
          .where(eq(warehouses.isActive, true))
          .orderBy(warehouses.id)
          .limit(1);
        const activeWarehouse = activeWarehouses.at(0);
        if (!activeWarehouse) {
          throw new Error('No active warehouse found');
        }
        warehouseId = activeWarehouse.id;
      } else {
        const existingWarehouses = await tx
          .select({ id: warehouses.id })
          .from(warehouses)
          .where(eq(warehouses.id, warehouseId))
          .limit(1);
        if (!existingWarehouses.at(0)) {
          throw new Error(`Warehouse #${String(warehouseId)} not found`);
        }
      }

      await tx
        .insert(inventoryBalances)
        .values({
          variantId: update.variantId,
          warehouseId,
          onHand: 0,
          reserved: 0,
        })
        .onConflictDoNothing();
      const balanceRows = await tx
        .select({ onHand: inventoryBalances.onHand })
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.variantId, update.variantId),
            eq(inventoryBalances.warehouseId, warehouseId),
          ),
        )
        .for('update');
      const currentQty = balanceRows.at(0)?.onHand ?? 0;
      oldQty = currentQty;
      const diff = update.quantity - currentQty;

      if (diff !== 0) {
        await adjustStock(
          update.variantId,
          warehouseId,
          {
            movementType: 'adjustment',
            quantity: diff,
            notes: update.notes || 'Admin manual update',
          },
          tx,
        );
      }
    });

    await this.auditLogService.logAction({
      adminUserId: actor?.userId,
      entityType: 'variant',
      entityId: String(update.variantId),
      action: 'update_inventory',
      oldValues: {
        onHand: oldQty,
      },
      newValues: {
        onHand: update.quantity,
        notes: update.notes,
      },
    });
  }

  async bulkUpdateStock(updates: InventoryUpdate[], actor?: InventoryActor): Promise<void> {
    for (const update of updates) {
      await this.updateStock(update, actor);
    }
  }

  async getLowStockAlerts(threshold?: number): Promise<LowStockResult[]> {
    return getLowStock(threshold);
  }
}

export function createAdminInventoryService(
  auditLogService: InventoryAuditPort,
): IAdminInventoryService {
  return new AdminInventoryService(auditLogService);
}
