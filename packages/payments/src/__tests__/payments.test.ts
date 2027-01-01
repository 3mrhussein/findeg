import { describe, expect, it } from 'vitest';
import { PAYMENTS_CONTEXT, type PaymentsContextDescriptor } from '../index';

describe('@findeg/payments', () => {
  it('exposes its bounded context descriptor', () => {
    const descriptor: PaymentsContextDescriptor = PAYMENTS_CONTEXT;
    expect(descriptor).toEqual({
      name: '@findeg/payments',
      schema: 'payments',
    });
  });
});
