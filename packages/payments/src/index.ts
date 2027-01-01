/**
 * Payments bounded context (`@findeg/payments`).
 *
 * Owns payment methods, the append-only payment events ledger, derived payment status,
 * and per-city delivery fees.
 */
import type { PaymentsContextDescriptor } from './types';

export const PAYMENTS_CONTEXT: PaymentsContextDescriptor = {
  name: '@findeg/payments',
  schema: 'payments',
} as const;

export type { PaymentsContextDescriptor };
