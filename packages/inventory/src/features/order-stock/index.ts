import type { InventoryQueryTransaction } from '../../helpers/database';
import {
  consumeOrderStock as dbConsumeOrderStock,
  releaseOrderStock as dbReleaseOrderStock,
  reserve as dbReserve,
  StockReservationStateError,
  type ReservationLine,
  type ReservedStock,
  type ReserveStockErrorCode,
  type StockShortfall,
} from '../inventory-queries/helpers/stock-reservations';

export { StockReservationStateError };
export type { ReservationLine, ReservedStock, ReserveStockErrorCode, StockShortfall };

/**
 * Reserves stock for `orderId` inside the caller's transaction, locking balances in
 * variant → warehouse order and delegating allocation exclusively to domain `allocateStock`.
 */
export function reserve(tx: InventoryQueryTransaction, orderId: number, lines: ReservationLine[]) {
  return dbReserve(tx, orderId, lines);
}

/** Consumes an order's reserved stock on delivery within the caller's transaction (or its own). */
export function consumeOrderStock(orderId: number, tx?: InventoryQueryTransaction) {
  return dbConsumeOrderStock(orderId, tx);
}

/** Releases an order's reserved stock on cancellation within the caller's transaction (or its own). */
export function releaseOrderStock(orderId: number, tx?: InventoryQueryTransaction) {
  return dbReleaseOrderStock(orderId, tx);
}
