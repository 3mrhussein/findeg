/** What a handler did with a row: send it, or decide it must never be sent. */
export type OutboxHandlerResult = 'delivered' | 'expired';

export interface OutboxHandlerContext {
  /** The row id, derived from the business fact; use it as the provider idempotency key. */
  rowId: string;
  /** 1-based attempt number (counts reclaimed leases too). */
  attempt: number;
}

/**
 * Delivers one outbox row. Throwing schedules a retry; returning `'expired'` ends the row without
 * sending (a secret-bearing row whose request has expired).
 */
export type OutboxHandler = (
  payload: Record<string, unknown>,
  context: OutboxHandlerContext,
) => Promise<OutboxHandlerResult>;

export type OutboxHandlers = Record<string, OutboxHandler>;

export interface DrainResult {
  claimed: number;
  delivered: number;
  retried: number;
  exhausted: number;
  expired: number;
  /** Rows whose lease was reclaimed by another drain before this one finished. */
  leaseLost: number;
}

/** Row ids and kinds for Order Acceptance and Guest Order Access belong to Orders (ADR-0020). */
export {
  GUEST_ACCESS_KIND,
  guestAccessId,
  ORDER_ACCEPTED_KIND,
  ORDER_CONFIRMED_KIND,
  orderAcceptedId,
  orderConfirmedId,
} from '@findeg/orders';

export { ORDER_STATUS_KIND, orderStatusId } from '@findeg/orders';
export { CATALOG_CHANGED_KIND, catalogChangedId } from '@findeg/catalog';
export { NOTIFIED_ORDER_STATUSES, isNotifiedOrderStatus } from '@findeg/domain';
export type { NotifiedOrderStatus } from '@findeg/domain';

export const PARTNER_INVITATION_KIND = 'partner-invitation';

/**
 * Row id for one Partner Invitation email. A resend is a new fact, so `delivery` is unique per
 * issue or resend (the id alone would be deduplicated against the original invite).
 */
export const partnerInvitationId = (invitationId: number, delivery: string) =>
  `${PARTNER_INVITATION_KIND}:${invitationId}:${delivery}`;
