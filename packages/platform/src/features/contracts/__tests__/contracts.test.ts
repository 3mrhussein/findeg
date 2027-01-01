import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineEventContract, EVENT_ENVELOPE_SCHEMA } from '../index';

describe('platform contracts', () => {
  it('validates the generic event envelope schema', () => {
    const valid = EVENT_ENVELOPE_SCHEMA.parse({
      eventId: 'evt-1',
      version: 1,
      type: 'orders.accepted',
      payload: { orderId: 42 },
    });

    expect(valid.eventId).toBe('evt-1');
    expect(EVENT_ENVELOPE_SCHEMA.safeParse({ eventId: '', version: 0, type: '' }).success).toBe(
      false,
    );
  });

  it('defines and validates versioned event contracts', () => {
    const orderAcceptedV1 = defineEventContract('orders.accepted', 1, {
      orderId: z.number().int().positive(),
    });

    expect(orderAcceptedV1.type).toBe('orders.accepted');
    expect(orderAcceptedV1.version).toBe(1);

    const parsed = orderAcceptedV1.parse({
      eventId: 'evt-123',
      version: 1,
      type: 'orders.accepted',
      payload: { orderId: 7 },
    });
    expect(parsed.payload.orderId).toBe(7);

    expect(
      orderAcceptedV1.safeParse({
        eventId: 'evt-123',
        version: 2,
        type: 'orders.accepted',
        payload: { orderId: 7 },
      }).success,
    ).toBe(false);
    expect(
      orderAcceptedV1.safeParse({
        eventId: 'evt-123',
        version: 1,
        type: 'orders.accepted',
        payload: { orderId: -1 },
      }).success,
    ).toBe(false);
  });
});
