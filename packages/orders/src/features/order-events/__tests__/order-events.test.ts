import { describe, expect, it } from 'vitest';
import { isNotifiedOrderStatus } from '@findeg/domain';
import {
  ORDER_ACCEPTED_KIND,
  ORDER_CONFIRMED_KIND,
  ORDER_STATUS_KIND,
  orderAcceptedId,
  orderConfirmedId,
  orderStatusId,
} from '../index';

describe('Order event message protocols', () => {
  it('defines order.accepted v1 kind and deterministic row id per Order ID', () => {
    expect(ORDER_ACCEPTED_KIND).toBe('order.accepted');
    expect(orderAcceptedId(42)).toBe('order.accepted:42');
    expect(orderAcceptedId(42)).toBe(orderAcceptedId(42));
    expect(orderAcceptedId(42)).not.toBe(orderAcceptedId(43));
  });

  it('defines order.confirmed v1 kind and deterministic row id per Order ID', () => {
    expect(ORDER_CONFIRMED_KIND).toBe('order.confirmed');
    expect(orderConfirmedId(42)).toBe('order.confirmed:42');
    expect(orderConfirmedId(42)).toBe(orderConfirmedId(42));
    expect(orderConfirmedId(42)).not.toBe(orderConfirmedId(43));
  });

  it('keeps the status message kind and one durable row id per Order Reference and status', () => {
    expect(ORDER_STATUS_KIND).toBe('order-status');
    expect(orderStatusId('FE-000001', 'shipped')).toBe('order-status:FE-000001:shipped');
    expect(orderStatusId('FE-000001', 'shipped')).toBe(orderStatusId('FE-000001', 'shipped'));
    expect(orderStatusId('FE-000001', 'shipped')).not.toBe(orderStatusId('FE-000001', 'delivered'));
  });

  it('notifies customers only about the Domain-defined statuses', () => {
    expect(isNotifiedOrderStatus('shipped')).toBe(true);
    expect(isNotifiedOrderStatus('processing')).toBe(false);
  });
});
