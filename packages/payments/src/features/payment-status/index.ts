import type { PaymentsReadExecutor } from '../../helpers/database';

export const DERIVED_PAYMENT_STATUSES = [
  'unpaid',
  'partially_paid',
  'paid',
  'overpaid',
  'partly_refunded',
  'refund_due',
  'refunded',
] as const;

export type DerivedPaymentStatus = (typeof DERIVED_PAYMENT_STATUSES)[number];

export const PAYMENT_LEDGER_EVENT_TYPES = [
  'customer_reported',
  'verified_received',
  'cod_collected',
  'write_off_approved',
  'refund_issued',
  'entry_reversed',
] as const;

export type PaymentLedgerEventType = (typeof PAYMENT_LEDGER_EVENT_TYPES)[number];

export interface PaymentLedgerEvent {
  readonly type: PaymentLedgerEventType;
  /** Non-negative amount in integer piasters (minor units). */
  readonly amountPiasters: bigint;
  /** Target event type reversed by `entry_reversed`. Defaults to verified money. */
  readonly reversesType?: Exclude<PaymentLedgerEventType, 'entry_reversed'>;
}

export interface PaymentLedgerSummary {
  readonly verifiedPiasters: bigint;
  readonly writeOffPiasters: bigint;
  readonly refundPiasters: bigint;
  readonly receivedPiasters: bigint;
  readonly netPiasters: bigint;
}

export interface DerivePaymentStatusInput {
  readonly orderStatus: string;
  readonly orderTotalPiasters: bigint;
  readonly events: readonly PaymentLedgerEvent[];
}

export interface OrderPaymentStatusInput {
  readonly orderId: number;
  readonly orderStatus: string;
  readonly orderTotalPiasters: bigint;
  /** Legacy stored status fallback until Phase 6 adds `payments.payment_events`. */
  readonly legacyPaymentStatus?: string;
  /** Optional ledger events when supplied by callers or Phase 6 ledger reads. */
  readonly events?: readonly PaymentLedgerEvent[];
}

export interface OrderPaymentStatusResult extends PaymentLedgerSummary {
  readonly orderId: number;
  readonly status: DerivedPaymentStatus;
  readonly source: 'ledger' | 'legacy_fallback';
}

const DERIVED_STATUS_SET: ReadonlySet<string> = new Set(DERIVED_PAYMENT_STATUSES);

function isDerivedPaymentStatus(value: string): value is DerivedPaymentStatus {
  return DERIVED_STATUS_SET.has(value);
}

/**
 * Aggregates append-only payment ledger events into verified, write-off, refund, received, and net
 * minor-unit totals (ADR-0026). `customer_reported` events never alter any total.
 */
export function summarizePaymentLedger(
  events: readonly PaymentLedgerEvent[],
): PaymentLedgerSummary {
  let verifiedPiasters = 0n;
  let writeOffPiasters = 0n;
  let refundPiasters = 0n;

  for (const event of events) {
    switch (event.type) {
      case 'customer_reported':
        break;
      case 'cod_collected':
      case 'verified_received':
        verifiedPiasters += event.amountPiasters;
        break;
      case 'write_off_approved':
        writeOffPiasters += event.amountPiasters;
        break;
      case 'refund_issued':
        refundPiasters += event.amountPiasters;
        break;
      case 'entry_reversed':
        if (event.reversesType === 'write_off_approved') {
          writeOffPiasters -= event.amountPiasters;
        } else if (event.reversesType === 'refund_issued') {
          refundPiasters -= event.amountPiasters;
        } else if (event.reversesType !== 'customer_reported') {
          verifiedPiasters -= event.amountPiasters;
        }
        break;
    }
  }

  const receivedPiasters = verifiedPiasters + writeOffPiasters;
  const netPiasters = verifiedPiasters - refundPiasters;
  return {
    verifiedPiasters,
    writeOffPiasters,
    refundPiasters,
    receivedPiasters,
    netPiasters,
  };
}

/**
 * Derives an order's payment status top-to-bottom from append-only ledger events (ADR-0026).
 */
export function derivePaymentStatus(input: DerivePaymentStatusInput): DerivedPaymentStatus {
  const { orderStatus, orderTotalPiasters, events } = input;
  const { writeOffPiasters, refundPiasters, receivedPiasters, netPiasters } =
    summarizePaymentLedger(events);

  if (
    orderStatus === 'refunded' ||
    (receivedPiasters > 0n && refundPiasters > 0n && netPiasters <= 0n)
  ) {
    return 'refunded';
  }
  if (orderStatus === 'cancelled' && netPiasters > 0n) {
    return 'refund_due';
  }
  if (netPiasters > orderTotalPiasters) {
    return 'overpaid';
  }
  if (
    receivedPiasters >= orderTotalPiasters &&
    netPiasters + writeOffPiasters < orderTotalPiasters
  ) {
    return 'partly_refunded';
  }
  if (receivedPiasters >= orderTotalPiasters) {
    return 'paid';
  }
  if (receivedPiasters > 0n) {
    return 'partially_paid';
  }
  return 'unpaid';
}

/**
 * Synchronous in-transaction read contract consumed by `@findeg/orders` inside the caller's
 * Postgres transaction (ADR-0026). Phase 6 replaces the legacy fallback with a query against
 * `payments.payment_events` via `tx` without changing callers or introducing `orders.payment_view`.
 */
export function getOrderPaymentStatus(
  _tx: PaymentsReadExecutor,
  input: OrderPaymentStatusInput,
): Promise<OrderPaymentStatusResult> {
  if (input.events) {
    const summary = summarizePaymentLedger(input.events);
    return Promise.resolve({
      orderId: input.orderId,
      status: derivePaymentStatus({
        orderStatus: input.orderStatus,
        orderTotalPiasters: input.orderTotalPiasters,
        events: input.events,
      }),
      ...summary,
      source: 'ledger',
    });
  }

  if (input.legacyPaymentStatus && isDerivedPaymentStatus(input.legacyPaymentStatus)) {
    return Promise.resolve({
      orderId: input.orderId,
      status: input.legacyPaymentStatus,
      verifiedPiasters: 0n,
      writeOffPiasters: 0n,
      refundPiasters: 0n,
      receivedPiasters: 0n,
      netPiasters: 0n,
      source: 'legacy_fallback',
    });
  }

  const summary = summarizePaymentLedger([]);
  return Promise.resolve({
    orderId: input.orderId,
    status: derivePaymentStatus({
      orderStatus: input.orderStatus,
      orderTotalPiasters: input.orderTotalPiasters,
      events: [],
    }),
    ...summary,
    source: 'ledger',
  });
}
