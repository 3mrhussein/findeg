import type { AcceptedOrder } from '../../types';
import type { ConfirmationTerms } from '../confirmation';
import type { EgyptianMobile, OrderBuyer, ShippingAddress } from '../order-contact';
import type { OrderReference } from '../order-reference';
import type { Quote } from '../quote';

/** What Order Acceptance needs: the buyer's details, the fresh Quote and its confirmation. */
export interface OrderAcceptanceRequest {
  reference: OrderReference;
  buyer: OrderBuyer;
  contactPhone: EgyptianMobile;
  shippingAddress: ShippingAddress;
  paymentMethod: string;
  /** The Order priced again at acceptance, never the client's copy. */
  quote: Quote;
  /** The confirmation the Customer gave for the terms they saw. */
  confirmation: string;
  /** Checkout's digest of Confirmation terms. */
  digestTerms: (terms: ConfirmationTerms) => string;
}

/** An accepted Order. Stock is reserved later at staff confirmation (ADR-0024). */
export interface OrderAcceptance {
  order: AcceptedOrder;
}
