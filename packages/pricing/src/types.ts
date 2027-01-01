/** Bounded context descriptor for `@findeg/pricing`. */
export interface PricingContextDescriptor {
  readonly name: '@findeg/pricing';
  readonly schema: 'pricing';
}

export type {
  PricingDatabase,
  PricingExecutor,
  PricingReadExecutor,
  PricingTransaction,
} from './helpers/database';
export type { DiscountRuleRow } from './features/discount-rules';
export type { ListOfferRow, ListOfferTerms } from './features/list-offers';
