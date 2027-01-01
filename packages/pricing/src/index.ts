/**
 * Pricing bounded context (`@findeg/pricing`).
 *
 * Owns catalogue prices, Tax Categories, VAT calculation, integer piaster rounding,
 * Discount Rules, and List Offers.
 */
import type { PricingContextDescriptor } from './types';

export const PRICING_CONTEXT: PricingContextDescriptor = {
  name: '@findeg/pricing',
  schema: 'pricing',
} as const;

export type { PricingContextDescriptor };
