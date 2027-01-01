/**
 * Order vocabulary for Staff and customer reads and lifecycle commands, Checkout (Quote, Order
 * Acceptance) and Guest Order Access. Uses explicit named exports only (no wildcard `export *`)
 * and stays connection-free on import.
 */
export { createOrders } from './helpers';
export type {
  AttributedOrderFilter,
  AttributedOrderRow,
  AttributedOrderTotalsRow,
  AttributedSalesRow,
  Order,
  OrderActivityEntry,
  OrderDatabase,
  OrderDetail,
  OrderExecutor,
  OrderFilters,
  OrderItem,
  OrderNote,
  OrderReadExecutor,
  Orders,
  OrdersDependencies,
  OrderStats,
  OrderStatsOptions,
  OrderTransaction,
} from './types';
export {
  OrderStatusSchema,
  OrderStatusUpdateSchema,
  PaymentStatusSchema,
  ShippingAddressSchema,
  VariantSnapshotSchema,
} from './features/input-schemas';
export type {
  OrderStatus,
  OrderStatusUpdate,
  PaymentStatus,
  ShippingAddress,
  VariantSnapshot,
} from './features/input-schemas';
export {
  ORDER_ACCEPTED_KIND,
  ORDER_CONFIRMED_KIND,
  ORDER_STATUS_KIND,
  orderAcceptedId,
  orderConfirmedId,
  orderStatusId,
} from './features/order-events';
export type {
  NotifiedOrderStatus,
  OrderAcceptedPayload,
  OrderConfirmedPayload,
  OrderStatusPayload,
} from './features/order-events';
export type { ConfirmOrderErrorCode } from './features/order-confirmation';
export type {
  UpdateTrackingErrorCode,
  UpdateTrackingResult,
} from './features/order-status-changes';
export {
  InvalidOrderStatusTransitionError,
  InvalidPaymentStatusTransitionError,
  OrderNotFoundError,
} from './features/order-errors';
export type {
  OrderStatusTransitionResult,
  PaymentStatusTransitionResult,
} from './features/order-errors';
export { assertCanWriteOrders, canWriteOrders } from './features/write-permission';
export type { OrderStaffActor } from './features/write-permission';
export { DomainError, NotAuthorizedError } from '@findeg/domain-errors';

export {
  CheckoutLineSchema,
  CheckoutOrderSchema,
  CheckoutShippingAddressSchema,
  CheckoutValidateSchema,
  ListCheckoutLineSchema,
} from './features/checkout-input';
export {
  QUOTE_TOKEN_TTL_MS,
  signQuoteToken,
  toSignedCheckoutQuote,
  verifyQuoteToken,
} from './features/checkout-quote';
export type { QuoteTokenVerification } from './features/checkout-quote';
export type { SignedCheckoutQuote } from './features/checkout-input';
export {
  CheckoutService,
  ORDER_SUCCESS_MESSAGES,
  createCheckoutService,
} from './features/order-acceptance';
export { computeOrderFingerprint } from './features/checkout-idempotency';
export {
  ListUnavailableError,
  SelectionInvalidError,
  UnavailableVariantError,
} from './features/checkout-errors';
export { hashCode, mintCode } from './features/guest-access-codes';
export { GUEST_ORDER_COOKIE, GUEST_ORDER_TOKEN_SECONDS } from './features/guest-access-token';
export {
  GUEST_ACCESS_KIND,
  GuestAccessService,
  createGuestAccessService,
  guestAccessId,
} from './features/guest-access';
export { GuestAccessRequestSchema, GuestAccessVerifySchema } from './features/guest-access-input';
export { readOrderPaymentStatus } from './features/order-reads';
export {
  checkoutIdempotencyQueries,
  getAttributedOrderTotals,
  getFirstAttributedOrderMonth,
  guestAccessQueries,
  hasPurchasedProduct,
  listAttributedOrders,
  listAttributedSalesRows,
  orderQueries,
} from './features/order-queries';
