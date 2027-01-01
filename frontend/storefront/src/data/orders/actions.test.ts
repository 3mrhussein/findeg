import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getSession, enqueue, validate, accept, createCheckoutService } = vi.hoisted(() => {
  const validate = vi.fn();
  const accept = vi.fn();
  return {
    getSession: vi.fn(),
    enqueue: vi.fn(),
    validate,
    accept,
    createCheckoutService: vi.fn((_options: { enqueue: unknown; quoteSecret: () => string }) => ({
      validate,
      accept,
    })),
  };
});

vi.mock('server-only', () => ({}));
vi.mock('@lib/session', () => ({ getSession }));
vi.mock('@findeg/backend/features/outbox', () => ({ enqueue }));
vi.mock('@findeg/env', () => ({
  default: { CHECKOUT_QUOTE_SECRET: 'test-storefront-checkout-quote-secret-32' },
}));
vi.mock('@findeg/orders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@findeg/orders')>()),
  createCheckoutService,
}));

import { placeOrder, quoteCheckout } from './actions';

const address = {
  fullName: 'Mona Ahmed',
  phone: '01012345678',
  city: 'Cairo',
  area: 'Nasr City',
  street: 'Makram Ebeid',
};

const validOrderInput = {
  source: 'cart' as const,
  lines: [{ variantId: 101, quantity: 1 }],
  confirmation: 'a'.repeat(64),
  quoteToken: 'payload.signature',
  paymentMethod: 'cod' as const,
  address,
  guestEmail: 'mona@example.com',
  checkoutKey: 'checkout-key-1',
  guestId: 'guest-device-1',
};

describe('storefront orders Server Actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue(null);
  });

  it('quotes checkout via defineAction public realm passing CHECKOUT_QUOTE_SECRET', async () => {
    const signedQuote = {
      lines: [
        { variantId: 101, quantity: 1, unitPrice: '10.00', discounts: [], lineTotal: '10.00' },
      ],
      shipping: '50.00',
      subtotal: '10.00',
      total: '60.00',
      currency: 'EGP',
      confirmation: 'a'.repeat(64),
      quoteToken: 'payload.signature',
    };
    validate.mockResolvedValueOnce({ success: true, data: signedQuote });

    const result = await quoteCheckout({
      source: 'cart',
      lines: [{ variantId: 101, quantity: 1 }],
    });

    expect(result).toEqual({ ok: true, data: signedQuote });
    expect(createCheckoutService).toHaveBeenCalledOnce();
    const options = createCheckoutService.mock.calls[0]?.[0];
    expect(options.enqueue).toBe(enqueue);
    expect(options.quoteSecret()).toBe('test-storefront-checkout-quote-secret-32');
  });

  it('returns typed error details when quote validation fails', async () => {
    validate.mockResolvedValueOnce({
      success: false,
      status: 422,
      error: { code: 'selection-invalid', message: 'Invalid selection', listItemIds: [7] },
    });

    const result = await quoteCheckout({
      source: 'list',
      publicCode: 'a'.repeat(32),
      lines: [{ listItemId: 7, variantId: 101, quantity: 1 }],
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'selection-invalid',
        details: { message: 'Invalid selection', listItemIds: [7] },
      },
    });
  });

  it('validates checkoutKey and rejects missing/blank keys before calling CheckoutService', async () => {
    const result = await placeOrder({ ...validOrderInput, checkoutKey: '   ' });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION_INVALID_INPUT');
    }
    expect(accept).not.toHaveBeenCalled();
  });

  it('never trusts client-supplied userId and always resolves optional session server-side', async () => {
    getSession.mockResolvedValueOnce({ userId: 77 });
    accept.mockResolvedValueOnce({
      success: true,
      status: 201,
      data: {
        order: {
          id: 5,
          orderReference: 'FE-ABC123',
          status: 'pending',
          paymentStatus: 'unpaid',
          totalAmount: '60.00',
          currency: 'EGP',
        },
        message: 'Order received',
      },
    });

    const spoofed = { ...validOrderInput, userId: 999 } as typeof validOrderInput;
    const result = await placeOrder(spoofed);

    expect(result.ok).toBe(true);
    expect(accept).toHaveBeenCalledOnce();
    const [orderArg, contextArg] = accept.mock.calls[0]!;
    expect('userId' in orderArg).toBe(false);
    expect('checkoutKey' in orderArg).toBe(false);
    expect('guestId' in orderArg).toBe(false);
    expect(contextArg).toEqual({
      userId: 77,
      guestId: 'guest-device-1',
      idempotencyKey: 'checkout-key-1',
    });
  });

  it('passes guest checkout context when unauthenticated and surfaces typed rejection codes', async () => {
    const freshQuote = {
      lines: [
        { variantId: 101, quantity: 1, unitPrice: '12.00', discounts: [], lineTotal: '12.00' },
      ],
      shipping: '50.00',
      subtotal: '12.00',
      total: '62.00',
      currency: 'EGP',
      confirmation: 'b'.repeat(64),
      quoteToken: 'fresh.signature',
    };
    accept.mockResolvedValueOnce({
      success: false,
      status: 409,
      error: {
        code: 'ORDERS_QUOTE_EXPIRED',
        message: 'Quote has expired; review the refreshed quote',
        quote: freshQuote,
      },
    });

    const result = await placeOrder(validOrderInput);

    expect(accept).toHaveBeenCalledWith(
      expect.objectContaining({
        confirmation: validOrderInput.confirmation,
        quoteToken: 'payload.signature',
      }),
      { userId: undefined, guestId: 'guest-device-1', idempotencyKey: 'checkout-key-1' },
    );
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'ORDERS_QUOTE_EXPIRED',
        details: {
          message: 'Quote has expired; review the refreshed quote',
          quote: freshQuote,
        },
      },
    });
  });
});
