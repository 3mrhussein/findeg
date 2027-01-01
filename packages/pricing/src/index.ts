/**
 * Pricing bounded context (`@findeg/pricing`).
 *
 * Owns catalogue prices, Tax Categories, VAT calculation, integer piaster rounding,
 * Discount Rules, and List Offers. Uses explicit named exports only (no wildcard `export *`)
 * and stays connection-free on import.
 */
import type { PricingContextDescriptor } from './types';

export const PRICING_CONTEXT: PricingContextDescriptor = {
  name: '@findeg/pricing',
  schema: 'pricing',
} as const;

export { getDiscountRulesByIds, listActiveDiscountRules } from './features/discount-rules';
export {
  copyListOffer,
  deleteListOffer,
  getListOffer,
  upsertListOffer,
} from './features/list-offers';

export type {
  DiscountRuleRow,
  ListOfferRow,
  ListOfferTerms,
  PricingContextDescriptor,
  PricingDatabase,
  PricingExecutor,
  PricingReadExecutor,
  PricingTransaction,
} from './types';
