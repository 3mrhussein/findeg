import { ORDER_ACCEPTED_KIND, ORDER_CONFIRMED_KIND, ORDER_STATUS_KIND } from './constants';
import type { NotifiedOrderStatus } from './types';

/** Row id for an order acceptance event (v1): one per Order ID. */
export const orderAcceptedId = (orderId: number) => `${ORDER_ACCEPTED_KIND}:${String(orderId)}`;

/** Row id for a status email: one per Order Reference and status. */
export const orderStatusId = (orderReference: string, status: NotifiedOrderStatus) =>
  `${ORDER_STATUS_KIND}:${orderReference}:${status}`;

/** Row id for an order confirmation event (v1): one per Order ID. */
export const orderConfirmedId = (orderId: number) => `${ORDER_CONFIRMED_KIND}:${String(orderId)}`;
