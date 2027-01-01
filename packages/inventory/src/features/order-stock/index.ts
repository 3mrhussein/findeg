import type { DbTransaction } from '@findeg/db/queries';
import {
  consumeOrderStock as dbConsumeOrderStock,
  InsufficientStockError,
  lockOrderStock as dbLockOrderStock,
  persistOrderStock as dbPersistOrderStock,
  releaseOrderStock as dbReleaseOrderStock,
  reserveOrderStock as dbReserveOrderStock,
  StockReservationStateError,
  type ReservationLine,
  type ReservedStock,
  type StockShortfall,
} from '@findeg/db/queries/stock-reservations';

export { InsufficientStockError, StockReservationStateError };
export type { ReservationLine, ReservedStock, StockShortfall };

/** Locks authoritative Stock Balances in variant → warehouse order within the caller's transaction. */
export function lockOrderStock(variantIds: number[], tx: DbTransaction) {
  return dbLockOrderStock(variantIds, tx);
}

/** Persists a Domain-allocated Stock Reservation under the caller's transaction and balance locks. */
export function persistOrderStock(
  orderId: number,
  reservedLines: ReservedStock[],
  tx: DbTransaction,
) {
  return dbPersistOrderStock(orderId, reservedLines, tx);
}

/** Reserves stock across active warehouses within the caller's transaction (or its own). */
export function reserveOrderStock(orderId: number, lines: ReservationLine[], tx?: DbTransaction) {
  return dbReserveOrderStock(orderId, lines, tx);
}

/** Consumes an order's reserved stock on delivery within the caller's transaction (or its own). */
export function consumeOrderStock(orderId: number, tx?: DbTransaction) {
  return dbConsumeOrderStock(orderId, tx);
}

/** Releases an order's reserved stock on cancellation within the caller's transaction (or its own). */
export function releaseOrderStock(orderId: number, tx?: DbTransaction) {
  return dbReleaseOrderStock(orderId, tx);
}
