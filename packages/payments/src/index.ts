/**
 * Payments bounded context (`@findeg/payments`).
 *
 * Owns payment methods, the append-only payment events ledger, derived payment status,
 * and per-city delivery fees. Uses explicit named exports only (no wildcard `export *`)
 * and stays connection-free on import.
 */
import type { PaymentsContextDescriptor } from './types';

export const PAYMENTS_CONTEXT: PaymentsContextDescriptor = {
  name: '@findeg/payments',
  schema: 'payments',
} as const;

export { getPaymentMethodsByUserId } from './features/payment-methods';
export {
  DERIVED_PAYMENT_STATUSES,
  PAYMENT_LEDGER_EVENT_TYPES,
  derivePaymentStatus,
  getOrderPaymentStatus,
  summarizePaymentLedger,
} from './features/payment-status';

export type {
  DerivedPaymentStatus,
  DerivePaymentStatusInput,
  OrderPaymentStatusInput,
  OrderPaymentStatusResult,
  PaymentLedgerEvent,
  PaymentLedgerEventType,
  PaymentLedgerSummary,
  PaymentMethodRow,
  PaymentsContextDescriptor,
  PaymentsDatabase,
  PaymentsExecutor,
  PaymentsReadExecutor,
  PaymentsTransaction,
} from './types';
