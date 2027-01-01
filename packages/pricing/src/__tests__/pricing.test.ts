import { describe, expect, it } from 'vitest';
import { PRICING_CONTEXT, type PricingContextDescriptor } from '../index';

describe('@findeg/pricing', () => {
  it('exposes its bounded context descriptor', () => {
    const descriptor: PricingContextDescriptor = PRICING_CONTEXT;
    expect(descriptor).toEqual({
      name: '@findeg/pricing',
      schema: 'pricing',
    });
  });
});
