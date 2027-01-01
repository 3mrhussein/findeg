/**
 * Inventory bounded context (`@findeg/inventory`).
 *
 * Owns variant stock levels, low-stock reads and admin stock updates. Values come from
 * `@findeg/domain`; persistence goes through `@findeg/db` query modules only.
 */
export { createInventoryService } from './features/inventory-read/index';
export { createAdminInventoryService } from './features/admin-inventory-service/index';
export * from './features/inventory-update/index';
export type * from './features/inventory-ports/types';
export type * from './features/admin-inventory-service/types';

export * from './features/metrics';
export {
  consumeOrderStock,
  InsufficientStockError,
  lockOrderStock,
  persistOrderStock,
  releaseOrderStock,
  reserveOrderStock,
  StockReservationStateError,
} from './features/order-stock/index';
export type { ReservationLine, ReservedStock, StockShortfall } from './features/order-stock/index';
export {
  deleteUnusedVariantBalances,
  VariantHasInventoryHistoryError,
} from './features/draft-variant-cleanup/index';
export type { InventoryTransaction } from './features/draft-variant-cleanup/index';
