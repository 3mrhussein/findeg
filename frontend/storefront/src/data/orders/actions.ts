'use server';

import { enqueue } from '@findeg/backend/features/outbox';
import { err, ok } from '@findeg/domain-errors';
import env from '@findeg/env';
import { CheckoutOrderSchema, CheckoutValidateSchema, createCheckoutService } from '@findeg/orders';
import { z } from 'zod';
import { getSession } from '@lib/session';
import { defineAction } from '../_shared/define-action';

const PLACE_ORDER_SCHEMA = CheckoutOrderSchema.and(
  z.object({
    quoteToken: z.string().min(1),
    checkoutKey: z.string().trim().min(1).max(255),
    guestId: z.string().trim().min(1).max(200).optional(),
  }),
);

function checkoutService() {
  return createCheckoutService({
    enqueue,
    quoteSecret: () => env.CHECKOUT_QUOTE_SECRET,
  });
}

/**
 * Computes an authoritative Checkout Quote with a stateless 15-minute HMAC-signed token.
 * Explicitly opts into the `public` realm (ADR-0023 / #652 §4).
 */
export const quoteCheckout = defineAction({
  realm: { realm: 'public' },
  input: CheckoutValidateSchema,
  handler: async ({ input }) => {
    const result = await checkoutService().validate(input);
    if (!result.success) {
      return err(result.error.code, {
        message: result.error.message,
        ...(result.error.listItemIds ? { listItemIds: result.error.listItemIds } : {}),
      });
    }
    return ok(result.data);
  },
});

/**
 * Accepts a cart or school-list Order with idempotency and quote-expiry verification.
 * Any optional Customer session is resolved strictly server-side; client-supplied `userId`
 * is never accepted. Checkout key and guest id travel as validated input fields rather than
 * HTTP headers (ADR-0023 / #652 §§2, 4).
 */
export const placeOrder = defineAction({
  realm: { realm: 'public' },
  input: PLACE_ORDER_SCHEMA,
  handler: async ({ input }) => {
    const session = await getSession();
    const userId = session?.userId ? Number(session.userId) : undefined;
    const { checkoutKey, guestId, ...orderInput } = input;

    const result = await checkoutService().accept(orderInput, {
      userId,
      guestId,
      idempotencyKey: checkoutKey,
    });
    if (!result.success) {
      return err(result.error.code, {
        message: result.error.message,
        ...(result.error.quote ? { quote: result.error.quote } : {}),
        ...(result.error.shortfalls ? { shortfalls: result.error.shortfalls } : {}),
        ...(result.error.listItemIds ? { listItemIds: result.error.listItemIds } : {}),
      });
    }
    return ok(result.data);
  },
});
