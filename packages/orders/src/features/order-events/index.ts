/**
 * The pure Order event message protocol consumed by Backend Outbox / Worker. Row identity and
 * payloads are owned by Orders; delivery stays in the worker.
 */
export { ORDER_ACCEPTED_KIND, ORDER_CONFIRMED_KIND, ORDER_STATUS_KIND } from './constants';
export { orderAcceptedId, orderConfirmedId, orderStatusId } from './helpers';
export type {
  NotifiedOrderStatus,
  OrderAcceptedPayload,
  OrderConfirmedPayload,
  OrderStatusPayload,
} from './types';
