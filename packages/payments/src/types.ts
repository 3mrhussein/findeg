/** Bounded context descriptor for `@findeg/payments`. */
export interface PaymentsContextDescriptor {
  readonly name: '@findeg/payments';
  readonly schema: 'payments';
}

export type {
  PaymentsDatabase,
  PaymentsExecutor,
  PaymentsReadExecutor,
  PaymentsTransaction,
} from './helpers/database';
export type { PaymentMethodRow } from './features/payment-methods';
export type {
  DerivedPaymentStatus,
  DerivePaymentStatusInput,
  OrderPaymentStatusInput,
  OrderPaymentStatusResult,
  PaymentLedgerEvent,
  PaymentLedgerEventType,
  PaymentLedgerSummary,
} from './features/payment-status';
