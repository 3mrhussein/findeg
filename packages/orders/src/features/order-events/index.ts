/**
 * The pure Order-status message protocol consumed by Backend Outbox. Row identity and the
 * customer-facing notified statuses are the Domain's; delivery stays in Backend.
 */
export { ORDER_CONFIRMED_KIND, ORDER_STATUS_KIND } from './constants';
export { orderConfirmedId, orderStatusId } from './helpers';
export type { NotifiedOrderStatus, OrderConfirmedPayload, OrderStatusPayload } from './types';
