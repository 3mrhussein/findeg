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
): Promise<void> {
  return dbPersistOrderStock(orderId, reservedLines, tx);
}

/** Reserves Stock for an Order in the caller's transaction, throwing `InsufficientStockError` on shortfall. */
export function reserveOrderStock(
  orderId: number,
  lines: ReservationLine[],
  tx: DbTransaction,
): Promise<ReservedStock[]> {
  return dbReserveOrderStock(orderId, lines, tx);
}

/** Consumes an Order's Stock Reservation at delivery within the caller's transaction. Idempotent per Order. */
export function consumeOrderStock(orderId: number, tx: DbTransaction): Promise<boolean> {
  return dbConsumeOrderStock(orderId, tx);
}

/** Releases an Order's Stock Reservation on cancellation within the caller's transaction. Idempotent per Order. */
export function releaseOrderStock(orderId: number, tx: DbTransaction): Promise<boolean> {
  return dbReleaseOrderStock(orderId, tx);
}
