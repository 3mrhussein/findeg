import { describe, expect, it } from 'vitest';
import {
  derivePaymentStatus,
  getOrderPaymentStatus,
  summarizePaymentLedger,
  type PaymentLedgerEvent,
} from '../index';
import type { PaymentsReadExecutor } from '../../../helpers/database';

const dummyTx = {
  select: () => {
    throw new Error('unexpected DB call');
  },
} as unknown as PaymentsReadExecutor;

describe('derivePaymentStatus (ADR-0026 rules top-to-bottom)', () => {
  it('returns unpaid when there are no events', () => {
    expect(
      derivePaymentStatus({ orderStatus: 'pending', orderTotalPiasters: 10000n, events: [] }),
    ).toBe('unpaid');
  });

  it('never changes status on customer_reported events', () => {
    const events: PaymentLedgerEvent[] = [
      { type: 'customer_reported', amountPiasters: 10000n },
      { type: 'entry_reversed', amountPiasters: 5000n, reversesType: 'customer_reported' },
    ];
    expect(
      derivePaymentStatus({ orderStatus: 'pending', orderTotalPiasters: 10000n, events }),
    ).toBe('unpaid');
    expect(summarizePaymentLedger(events)).toEqual({
      verifiedPiasters: 0n,
      writeOffPiasters: 0n,
      refundPiasters: 0n,
      receivedPiasters: 0n,
      netPiasters: 0n,
    });
  });

  it('returns partially_paid when received is positive but below total', () => {
    expect(
      derivePaymentStatus({
        orderStatus: 'delivered',
        orderTotalPiasters: 10000n,
        events: [{ type: 'cod_collected', amountPiasters: 4000n }],
      }),
    ).toBe('partially_paid');
  });

  it('returns paid when verified money plus write-offs covers total', () => {
    expect(
      derivePaymentStatus({
        orderStatus: 'delivered',
        orderTotalPiasters: 10000n,
        events: [
          { type: 'cod_collected', amountPiasters: 9500n },
          { type: 'write_off_approved', amountPiasters: 500n },
        ],
      }),
    ).toBe('paid');
  });

  it('returns paid when a full write-off covers total with no refund', () => {
    expect(
      derivePaymentStatus({
        orderStatus: 'delivered',
        orderTotalPiasters: 10000n,
        events: [{ type: 'write_off_approved', amountPiasters: 10000n }],
      }),
    ).toBe('paid');
  });

  it('returns overpaid when net exceeds order total', () => {
    expect(
      derivePaymentStatus({
        orderStatus: 'confirmed',
        orderTotalPiasters: 10000n,
        events: [
          { type: 'verified_received', amountPiasters: 8000n },
          { type: 'cod_collected', amountPiasters: 4000n },
        ],
      }),
    ).toBe('overpaid');
  });

  it('returns partly_refunded when received covered total and net + writeOffs is below total', () => {
    expect(
      derivePaymentStatus({
        orderStatus: 'delivered',
        orderTotalPiasters: 10000n,
        events: [
          { type: 'cod_collected', amountPiasters: 10000n },
          { type: 'refund_issued', amountPiasters: 2500n },
        ],
      }),
    ).toBe('partly_refunded');

    expect(
      derivePaymentStatus({
        orderStatus: 'delivered',
        orderTotalPiasters: 10000n,
        events: [
          { type: 'cod_collected', amountPiasters: 9000n },
          { type: 'write_off_approved', amountPiasters: 1000n },
          { type: 'refund_issued', amountPiasters: 1000n },
        ],
      }),
    ).toBe('partly_refunded');
  });

  it('returns paid when excess is refunded down to exact order total', () => {
    expect(
      derivePaymentStatus({
        orderStatus: 'delivered',
        orderTotalPiasters: 10000n,
        events: [
          { type: 'verified_received', amountPiasters: 12000n },
          { type: 'refund_issued', amountPiasters: 2000n },
        ],
      }),
    ).toBe('paid');
  });

  it('returns refund_due when cancelled and net is positive (taking precedence over overpaid/paid)', () => {
    expect(
      derivePaymentStatus({
        orderStatus: 'cancelled',
        orderTotalPiasters: 10000n,
        events: [{ type: 'verified_received', amountPiasters: 12000n }],
      }),
    ).toBe('refund_due');
  });

  it('returns refunded when orderStatus is refunded or all received money was returned', () => {
    expect(
      derivePaymentStatus({ orderStatus: 'refunded', orderTotalPiasters: 10000n, events: [] }),
    ).toBe('refunded');

    expect(
      derivePaymentStatus({
        orderStatus: 'cancelled',
        orderTotalPiasters: 10000n,
        events: [
          { type: 'verified_received', amountPiasters: 10000n },
          { type: 'refund_issued', amountPiasters: 10000n },
        ],
      }),
    ).toBe('refunded');
  });

  it('reverses verified, write-off, and refund events accurately', () => {
    const events: PaymentLedgerEvent[] = [
      { type: 'cod_collected', amountPiasters: 10000n },
      { type: 'entry_reversed', amountPiasters: 4000n },
      { type: 'write_off_approved', amountPiasters: 1000n },
      { type: 'entry_reversed', amountPiasters: 500n, reversesType: 'write_off_approved' },
      { type: 'refund_issued', amountPiasters: 2000n },
      { type: 'entry_reversed', amountPiasters: 1000n, reversesType: 'refund_issued' },
    ];
    expect(summarizePaymentLedger(events)).toEqual({
      verifiedPiasters: 6000n,
      writeOffPiasters: 500n,
      refundPiasters: 1000n,
      receivedPiasters: 6500n,
      netPiasters: 5000n,
    });
    expect(
      derivePaymentStatus({ orderStatus: 'delivered', orderTotalPiasters: 10000n, events }),
    ).toBe('partially_paid');
  });

  it('handles zero-total orders as paid under received >= total', () => {
    expect(
      derivePaymentStatus({ orderStatus: 'confirmed', orderTotalPiasters: 0n, events: [] }),
    ).toBe('paid');
  });
});

describe('getOrderPaymentStatus', () => {
  it('derives from explicit events when provided', async () => {
    const result = await getOrderPaymentStatus(dummyTx, {
      orderId: 7,
      orderStatus: 'delivered',
      orderTotalPiasters: 5000n,
      events: [{ type: 'cod_collected', amountPiasters: 5000n }],
    });
    expect(result).toEqual({
      orderId: 7,
      status: 'paid',
      verifiedPiasters: 5000n,
      writeOffPiasters: 0n,
      refundPiasters: 0n,
      receivedPiasters: 5000n,
      netPiasters: 5000n,
      source: 'ledger',
    });
  });

  it('falls back to legacyPaymentStatus when no ledger events exist yet', async () => {
    const result = await getOrderPaymentStatus(dummyTx, {
      orderId: 8,
      orderStatus: 'pending',
      orderTotalPiasters: 5000n,
      legacyPaymentStatus: 'paid',
    });
    expect(result).toEqual({
      orderId: 8,
      status: 'paid',
      verifiedPiasters: 0n,
      writeOffPiasters: 0n,
      refundPiasters: 0n,
      receivedPiasters: 0n,
      netPiasters: 0n,
      source: 'legacy_fallback',
    });
  });

  it('derives from empty events when legacyPaymentStatus is omitted or unknown', async () => {
    const result = await getOrderPaymentStatus(dummyTx, {
      orderId: 9,
      orderStatus: 'pending',
      orderTotalPiasters: 5000n,
    });
    expect(result.status).toBe('unpaid');
    expect(result.source).toBe('ledger');

    const unknown = await getOrderPaymentStatus(dummyTx, {
      orderId: 10,
      orderStatus: 'pending',
      orderTotalPiasters: 5000n,
      legacyPaymentStatus: 'unknown_status',
    });
    expect(unknown.status).toBe('unpaid');
    expect(unknown.source).toBe('ledger');
  });
});
