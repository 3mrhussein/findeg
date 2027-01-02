/**
 * Inventory bounded context (`@findeg/inventory`).
 *
 * Uses explicit named exports only (no wildcard re-exports) and stays connection-free
 * on import: `@findeg/db/connection` is resolved lazily when no executor is supplied.
 */
export { createInventoryService } from './features/inventory-read/index';
export { createAdminInventoryService } from './features/admin-inventory-service/index';
export {
  InventoryUpdateBodySchema,
  InventoryUpdateSchema,
  type InventoryUpdate,
} from './features/inventory-update/index';
export type {
  IInventoryRepository,
  InventoryBalanceResult,
  LowStockResult,
  StockMovementInput,
} from './features/inventory-ports/types';
export type {
  IAdminInventoryService,
  InventoryActor,
  InventoryAuditPort,
} from './features/admin-inventory-service/types';

export { getInventoryLowStockCount } from './features/metrics';
export {
  adjustStock,
  getAllBalances,
  getAvailableQuantitiesByVariantIds,
  getBalance,
  getInStockVariantIds,
  getLowStock,
  getLowStockCountRaw,
  getStockFactsByVariantIds,
  getStockTotalsByVariantIds,
  releaseReservation,
  reserveStock,
  type InventoryBalanceRow,
  type StockMovementRow,
  type WarehouseRow,
} from './features/inventory-queries';
export type {
  InventoryExecutor,
  InventoryQueryDatabase,
  InventoryQueryTransaction,
} from './helpers/database';
export {
  consumeOrderStock,
  releaseOrderStock,
  reserve,
  StockReservationStateError,
  type ReservationLine,
  type ReservedStock,
  type ReserveStockErrorCode,
  type StockShortfall,
} from './features/order-stock/index';
export {
  deleteUnusedVariantBalances,
  getVariantIdsWithStockHistory,
  VariantHasInventoryHistoryError,
  type InventoryTransaction,
} from './features/draft-variant-cleanup/index';
