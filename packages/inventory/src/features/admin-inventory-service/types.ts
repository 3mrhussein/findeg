import type { LowStockResult } from '../inventory-ports/types';
import type { InventoryUpdate } from '../inventory-update';

export interface InventoryActor {
  readonly userId?: number;
}

export interface IAdminInventoryService {
  /**
   * Updates the stock quantity for a single variant.
   */
  updateStock(update: InventoryUpdate, actor?: InventoryActor): Promise<void>;

  /**
   * Performs a bulk update of stock quantities for multiple variants.
   */
  bulkUpdateStock(updates: InventoryUpdate[], actor?: InventoryActor): Promise<void>;

  /**
   * Retrieves inventory-only low-stock rows below the threshold (caller hydrates catalog metadata).
   */
  getLowStockAlerts(threshold?: number): Promise<LowStockResult[]>;
}

/** Audit delivery is supplied by infrastructure composition. */
export interface InventoryAuditPort {
  logAction(entry: {
    adminUserId?: number;
    entityType: string;
    entityId: string;
    action: string;
    oldValues?: Record<string, unknown>;
    newValues?: Record<string, unknown>;
  }): Promise<void>;
}
