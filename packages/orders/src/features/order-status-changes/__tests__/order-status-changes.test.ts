import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_CODES } from '@findeg/db/types';
import { consumeOrderStock, releaseOrderStock } from '@findeg/inventory';
import { audit, outbox } from '@findeg/platform';
import {
  InvalidOrderStatusTransitionError,
  InvalidPaymentStatusTransitionError,
  OrderNotFoundError,
} from '../../order-errors';
import { createOrders } from '../../../helpers';
import { fakeDatabase, storedOrder } from '../../../__tests__/fixture';

vi.mock('@findeg/platform', () => ({
  audit: {
    record: vi.fn(() => Promise.resolve({ id: 1 })),
    listByEntity: vi.fn(() => Promise.resolve([])),
  },
  outbox: {
    enqueue: vi.fn(() => Promise.resolve({ enqueued: true })),
  },
}));
vi.mock('@findeg/inventory', () => ({
  consumeOrderStock: vi.fn(() => Promise.resolve()),
  releaseOrderStock: vi.fn(() => Promise.resolve()),
}));

const writer = {
  kind: 'staff' as const,
  userId: 1,
  permissionCodes: [PERMISSION_CODES.ADMIN_ORDERS_WRITE],
};
const now = new Date('2026-10-14T08:00:00Z');

describe('Order status changes', () => {
  beforeEach(() => {
    vi.mocked(outbox.enqueue).mockClear();
    vi.mocked(audit.record).mockClear();
    vi.mocked(consumeOrderStock).mockClear();
    vi.mocked(releaseOrderStock).mockClear();
  });

  it('refuses target confirmed inside changeStatus and writes nothing', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'pending' })]);
    await expect(
      createOrders({ db: fake.db as never, now: () => now }).changeStatus(writer, 9, {
        status: 'confirmed',
      }),
    ).rejects.toMatchObject({
      name: 'InvalidOrderStatusTransitionError',
      from: 'pending',
      to: 'confirmed',
      allowedTargets: ['cancelled'],
    });
    expect(fake.callsTo('update')).toHaveLength(0);
    expect(audit.record).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('refuses confirmed -> confirmed inside changeStatus', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'confirmed' })]);
    await expect(
      createOrders({ db: fake.db as never, now: () => now }).changeStatus(writer, 9, {
        status: 'confirmed',
      }),
    ).rejects.toMatchObject({
      name: 'InvalidOrderStatusTransitionError',
      from: 'confirmed',
      to: 'confirmed',
    });
    expect(fake.callsTo('update')).toHaveLength(0);
  });

  it('cancelling a pending Order performs zero stock calls', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'pending' })]);
    const result = await createOrders({ db: fake.db as never, now: () => now }).changeStatus(
      writer,
      9,
      { status: 'cancelled' },
    );
    expect(result).toEqual({ changed: true, previousStatus: 'pending', status: 'cancelled' });
    expect(releaseOrderStock).not.toHaveBeenCalled();
    expect(consumeOrderStock).not.toHaveBeenCalled();
  });

  it('enqueues the customer notification for a notified status', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'processing' })]);
    await createOrders({ db: fake.db as never, now: () => now }).changeStatus(writer, 9, {
      status: 'shipped',
      trackingNumber: 'TRK-9',
    });
    expect(outbox.enqueue).toHaveBeenCalledWith(expect.anything(), {
      id: 'order-status:FE-000009:shipped',
      kind: 'order-status',
      payload: { orderId: 9, status: 'shipped' },
    });
    expect(fake.callsTo('set')[0].args[0]).toMatchObject({ status: 'shipped' });
  });

  it('records tracking and note changes only when they differ from the stored values', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'confirmed', trackingNumber: 'OLD' })]);
    await createOrders({ db: fake.db as never, now: () => now }).changeStatus(writer, 9, {
      status: 'processing',
      trackingNumber: 'NEW',
      adminNotes: 'packed',
    });
    expect(audit.record).toHaveBeenCalledWith(
      fake.db,
      expect.objectContaining({
        oldValues: { status: 'confirmed', trackingNumber: 'OLD', adminNotes: null },
        newValues: { status: 'processing', trackingNumber: 'NEW', adminNotes: 'packed' },
      }),
    );
  });

  it('reports an unchanged non-confirmed status without writing', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'processing' })]);
    const result = await createOrders({ db: fake.db as never }).changeStatus(writer, 9, {
      status: 'processing',
    });
    expect(result).toEqual({ changed: false, previousStatus: 'processing', status: 'processing' });
    expect(fake.callsTo('update')).toHaveLength(0);
  });

  it('consumes reserved stock through Inventory when an Order is delivered', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'shipped' })]);
    const result = await createOrders({ db: fake.db as never, now: () => now }).changeStatus(
      writer,
      9,
      { status: 'delivered' },
    );
    expect(result).toEqual({ changed: true, previousStatus: 'shipped', status: 'delivered' });
    expect(consumeOrderStock).toHaveBeenCalledWith(9, fake.db);
    expect(releaseOrderStock).not.toHaveBeenCalled();
  });

  it('releases reserved stock through Inventory when a confirmed or processing Order is cancelled', async () => {
    const confirmedFake = fakeDatabase([storedOrder({ status: 'confirmed' })]);
    const confirmedResult = await createOrders({
      db: confirmedFake.db as never,
      now: () => now,
    }).changeStatus(writer, 9, { status: 'cancelled' });
    expect(confirmedResult).toEqual({
      changed: true,
      previousStatus: 'confirmed',
      status: 'cancelled',
    });
    expect(releaseOrderStock).toHaveBeenCalledWith(9, confirmedFake.db);
    expect(consumeOrderStock).not.toHaveBeenCalled();

    vi.mocked(releaseOrderStock).mockClear();
    const processingFake = fakeDatabase([storedOrder({ status: 'processing' })]);
    const processingResult = await createOrders({
      db: processingFake.db as never,
      now: () => now,
    }).changeStatus(writer, 9, { status: 'cancelled' });
    expect(processingResult).toEqual({
      changed: true,
      previousStatus: 'processing',
      status: 'cancelled',
    });
    expect(releaseOrderStock).toHaveBeenCalledWith(9, processingFake.db);
    expect(consumeOrderStock).not.toHaveBeenCalled();
  });

  it('rejects an illegal status move with the allowed targets', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'pending' })]);
    await expect(
      createOrders({ db: fake.db as never }).changeStatus(writer, 9, { status: 'delivered' }),
    ).rejects.toMatchObject({
      name: 'InvalidOrderStatusTransitionError',
      allowedTargets: ['confirmed', 'cancelled'],
    });
    expect(fake.callsTo('update')).toHaveLength(0);
  });

  it('reports a missing Order before any change', async () => {
    const fake = fakeDatabase([]);
    await expect(
      createOrders({ db: fake.db as never }).changeStatus(writer, 404, { status: 'confirmed' }),
    ).rejects.toBeInstanceOf(OrderNotFoundError);
  });

  it('refunds a delivered, paid Order and records the refund action', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'delivered', paymentStatus: 'paid' })]);
    const result = await createOrders({ db: fake.db as never, now: () => now }).refund(writer, 9);
    expect(result).toEqual({ changed: true, previousStatus: 'delivered', status: 'refunded' });
    expect(audit.record).toHaveBeenCalledWith(
      fake.db,
      expect.objectContaining({ action: 'refund' }),
    );
    expect(fake.callsTo('set')[0].args[0]).toMatchObject({
      status: 'refunded',
      paymentStatus: 'refunded',
    });
  });

  it('maps a refund of an unpaid Order to the status transition error', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'delivered', paymentStatus: 'unpaid' })]);
    await expect(createOrders({ db: fake.db as never }).refund(writer, 9)).rejects.toBeInstanceOf(
      InvalidOrderStatusTransitionError,
    );
  });

  it('returns an already refunded Order without writing', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'refunded', paymentStatus: 'refunded' })]);
    const result = await createOrders({ db: fake.db as never }).refund(writer, 9);
    expect(result).toEqual({ changed: false, previousStatus: 'refunded', status: 'refunded' });
    expect(fake.callsTo('update')).toHaveLength(0);
  });

  it('marks a delivered Order as paid and records the payment audit entry', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'delivered', paymentStatus: 'unpaid' })]);
    const result = await createOrders({ db: fake.db as never, now: () => now }).changePaymentStatus(
      writer,
      9,
      'paid',
    );
    expect(result).toEqual({ changed: true, previousStatus: 'unpaid', status: 'paid' });
    expect(audit.record).toHaveBeenCalledWith(
      fake.db,
      expect.objectContaining({
        action: 'update_payment_status',
        oldValues: { paymentStatus: 'unpaid' },
        newValues: { paymentStatus: 'paid' },
      }),
    );
  });

  it('reports an unchanged payment status without writing', async () => {
    const fake = fakeDatabase([storedOrder({ paymentStatus: 'paid' })]);
    const result = await createOrders({ db: fake.db as never }).changePaymentStatus(
      writer,
      9,
      'paid',
    );
    expect(result).toEqual({ changed: false, previousStatus: 'paid', status: 'paid' });
    expect(fake.callsTo('update')).toHaveLength(0);
  });

  it('rejects an illegal payment move with the payment transition error', async () => {
    const fake = fakeDatabase([storedOrder({ paymentStatus: 'refunded' })]);
    await expect(
      createOrders({ db: fake.db as never }).changePaymentStatus(writer, 9, 'paid'),
    ).rejects.toBeInstanceOf(InvalidPaymentStatusTransitionError);
  });

  it('reports a missing Order for a payment change', async () => {
    await expect(
      createOrders({ db: fakeDatabase([]).db as never }).changePaymentStatus(writer, 404, 'paid'),
    ).rejects.toBeInstanceOf(OrderNotFoundError);
  });

  it('updates tracking number on an already-confirmed order without changing status or calling confirmOrder', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'confirmed', trackingNumber: null })]);
    const result = await createOrders({
      db: fake.db as never,
      now: () => now,
    }).updateTrackingNumber(writer, 9, 'AWB-999');
    expect(result).toEqual({ ok: true, data: { changed: true, trackingNumber: 'AWB-999' } });
    expect(fake.callsTo('set')[0].args[0]).toEqual({
      trackingNumber: 'AWB-999',
      updatedAt: now,
    });
    expect(audit.record).toHaveBeenCalledWith(
      fake.db,
      expect.objectContaining({
        action: 'update_tracking_number',
        oldValues: { trackingNumber: null },
        newValues: { trackingNumber: 'AWB-999' },
      }),
    );
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('returns typed errors for unauthorized, invalid, blank, or missing tracking number updates', async () => {
    const orders = createOrders({ db: fakeDatabase([]).db as never, now: () => now });
    expect(
      await orders.updateTrackingNumber({ kind: 'staff', userId: 2, permissionCodes: [] }, 9, 'A1'),
    ).toEqual({ ok: false, error: { code: 'ORDERS_NOT_AUTHORIZED' } });
    expect(await orders.updateTrackingNumber(writer, 0, 'A1')).toEqual({
      ok: false,
      error: { code: 'ORDERS_INVALID_ORDER_ID', details: { orderId: 0 } },
    });
    expect(await orders.updateTrackingNumber(writer, 9, '   ')).toEqual({
      ok: false,
      error: { code: 'ORDERS_INVALID_TRACKING_NUMBER' },
    });
    expect(await orders.updateTrackingNumber(writer, 404, 'A1')).toEqual({
      ok: false,
      error: { code: 'ORDERS_NOT_FOUND', details: { orderId: 404 } },
    });
  });

  it('treats an unchanged tracking number as a zero-write no-op', async () => {
    const fake = fakeDatabase([storedOrder({ status: 'confirmed', trackingNumber: 'AWB-999' })]);
    const result = await createOrders({
      db: fake.db as never,
      now: () => now,
    }).updateTrackingNumber(writer, 9, 'AWB-999');
    expect(result).toEqual({ ok: true, data: { changed: false, trackingNumber: 'AWB-999' } });
    expect(fake.callsTo('update')).toHaveLength(0);
    expect(audit.record).not.toHaveBeenCalled();
  });
});
