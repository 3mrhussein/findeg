import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionPayload } from '@findeg/identity';

const { getSession, orders, orderQueries, updateTag } = vi.hoisted(() => ({
  getSession: vi.fn(),
  updateTag: vi.fn(),
  orderQueries: {
    getReferencesByIds: vi.fn(),
  },
  orders: {
    get: vi.fn(),
    changeStatus: vi.fn(),
    confirmOrder: vi.fn(),
    updateTrackingNumber: vi.fn(),
    changePaymentStatus: vi.fn(),
  },
}));

vi.mock('server-only', () => ({}));
vi.mock('@lib/session', () => ({ getSession }));
vi.mock('next/cache', () => ({ updateTag }));
vi.mock('@findeg/orders', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@findeg/orders')>()),
  createOrders: () => orders,
  orderQueries,
}));

import {
  InvalidOrderStatusTransitionError,
  InvalidPaymentStatusTransitionError,
} from '@findeg/orders';
import {
  bulkConfirmOrdersAction,
  confirmOrderAction,
  updateOrderPaymentStatusAction,
  updateOrderStatusAction,
  updateOrderTrackingAction,
} from '@data/orders/actions';

const refused = { success: false, error: 'Not authorized to change orders' };

function staffSession(permissionCodes: string[]): SessionPayload {
  return {
    userId: 42,
    user: { id: 42, email: 'staff@example.com' },
    portalRole: 'staff',
    permissionCodes,
    activeRoleIds: [],
  } as unknown as SessionPayload;
}

describe('Dashboard order server actions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockReset();
    orders.changeStatus.mockResolvedValue(undefined);
    orders.confirmOrder.mockResolvedValue({
      ok: true,
      data: { changed: true, previousStatus: 'pending', status: 'confirmed' },
    });
    orders.changePaymentStatus.mockResolvedValue(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('refuses a status change without a session and never reaches the order service', async () => {
    getSession.mockResolvedValue(null);

    const result = await updateOrderStatusAction(7, { status: 'cancelled' });

    expect(result).toEqual(refused);
    expect(orders.changeStatus).not.toHaveBeenCalled();
    expect(updateTag).not.toHaveBeenCalled();
  });

  it('refuses a status change from Staff without order-write permission', async () => {
    getSession.mockResolvedValue(staffSession(['admin.orders.read']));

    const result = await updateOrderStatusAction(7, { status: 'cancelled' });

    expect(result).toEqual(refused);
    expect(orders.changeStatus).not.toHaveBeenCalled();
  });

  it('refuses a payment change without a session and never reaches the order service', async () => {
    getSession.mockResolvedValue(null);

    const result = await updateOrderPaymentStatusAction(7, 'paid');

    expect(result).toEqual(refused);
    expect(orders.changePaymentStatus).not.toHaveBeenCalled();
  });

  it('refuses a payment change from Staff without order-write permission', async () => {
    getSession.mockResolvedValue(staffSession(['admin.orders.read']));

    const result = await updateOrderPaymentStatusAction(7, 'paid');

    expect(result).toEqual(refused);
    expect(orders.changePaymentStatus).not.toHaveBeenCalled();
  });

  it('refuses a signed-in Customer even when they hold order-write permission', async () => {
    getSession.mockResolvedValue({
      ...staffSession(['admin.orders.write']),
      portalRole: 'customer',
    });

    const statusResult = await updateOrderStatusAction(7, { status: 'cancelled' });
    const paymentResult = await updateOrderPaymentStatusAction(7, 'paid');

    expect(statusResult).toEqual(refused);
    expect(paymentResult).toEqual(statusResult);
    expect(orders.changeStatus).not.toHaveBeenCalled();
    expect(orders.changePaymentStatus).not.toHaveBeenCalled();
  });

  it('passes the permitted Staff member to the order service as the actor', async () => {
    getSession.mockResolvedValue(staffSession(['admin.orders.write']));

    await expect(confirmOrderAction({ orderId: 7 })).resolves.toEqual({
      ok: true,
      data: { changed: true, previousStatus: 'pending', status: 'confirmed' },
    });
    await expect(updateOrderPaymentStatusAction(7, 'paid')).resolves.toMatchObject({
      success: true,
    });

    const actor = {
      kind: 'staff',
      userId: 42,
      permissionCodes: ['admin.orders.write'],
      activeRoleIds: [],
    };
    expect(orders.confirmOrder).toHaveBeenCalledWith(actor, 7);
    expect(orders.changeStatus).not.toHaveBeenCalled();
    expect(orders.changePaymentStatus).toHaveBeenCalledWith(actor, 7, 'paid');
  });

  it('refuses confirmOrderAction for unauthenticated, read-only staff, and customer sessions', async () => {
    getSession.mockResolvedValueOnce(null);
    expect(await confirmOrderAction({ orderId: 7 })).toEqual({
      ok: false,
      error: { code: 'AUTH_UNAUTHENTICATED' },
    });

    getSession.mockResolvedValueOnce(staffSession(['admin.orders.read']));
    expect(await confirmOrderAction({ orderId: 7 })).toEqual({
      ok: false,
      error: { code: 'AUTH_FORBIDDEN' },
    });

    getSession.mockResolvedValueOnce({
      ...staffSession(['admin.orders.write']),
      portalRole: 'customer',
    });
    expect(await confirmOrderAction({ orderId: 7 })).toEqual({
      ok: false,
      error: { code: 'AUTH_FORBIDDEN' },
    });
    expect(orders.confirmOrder).not.toHaveBeenCalled();
  });

  it('returns typed INVENTORY_INSUFFICIENT_STOCK shortfalls from confirmOrderAction and invalidates tags', async () => {
    getSession.mockResolvedValue(staffSession(['admin.orders.write']));
    const shortfalls = [{ variantId: 12, requested: 3, available: 1 }];
    orders.confirmOrder.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'INVENTORY_INSUFFICIENT_STOCK',
        details: { shortfalls },
      },
    });

    const result = await confirmOrderAction({ orderId: 7 });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'INVENTORY_INSUFFICIENT_STOCK',
        details: { shortfalls },
      },
    });
    expect(updateTag.mock.calls).toEqual([['orders'], ['dashboard']]);
  });

  it('reports per-order successes and shortfall failures from bulkConfirmOrdersAction using batch reference lookup', async () => {
    getSession.mockResolvedValue(staffSession(['admin.orders.write']));
    orderQueries.getReferencesByIds.mockResolvedValueOnce(
      new Map([
        [1, 'FE-000001'],
        [2, 'FE-000002'],
      ]),
    );
    orders.confirmOrder
      .mockResolvedValueOnce({
        ok: true,
        data: { changed: true, previousStatus: 'pending', status: 'confirmed' },
      })
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'INVENTORY_INSUFFICIENT_STOCK',
          details: { shortfalls: [{ variantId: 99, requested: 4, available: 1 }] },
        },
      });

    const result = await bulkConfirmOrdersAction({ orderIds: [1, 2] });

    expect(orderQueries.getReferencesByIds).toHaveBeenCalledTimes(1);
    expect(orderQueries.getReferencesByIds).toHaveBeenCalledWith([1, 2]);
    expect(orders.get).not.toHaveBeenCalled();
    expect(orders.confirmOrder).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      ok: true,
      data: {
        succeededCount: 1,
        failedCount: 1,
        results: [
          { orderId: 1, orderReference: 'FE-000001', ok: true, changed: true },
          {
            orderId: 2,
            orderReference: 'FE-000002',
            ok: false,
            error: {
              code: 'INVENTORY_INSUFFICIENT_STOCK',
              details: { shortfalls: [{ variantId: 99, requested: 4, available: 1 }] },
            },
          },
        ],
      },
    });
    expect(updateTag.mock.calls).toEqual([['orders'], ['dashboard']]);
  });

  it('propagates unexpected rejections from bulkConfirmOrdersAction after invalidating cache tags', async () => {
    getSession.mockResolvedValue(staffSession(['admin.orders.write']));
    orderQueries.getReferencesByIds.mockResolvedValueOnce(
      new Map([
        [1, 'FE-000001'],
        [2, 'FE-000002'],
      ]),
    );
    orders.confirmOrder
      .mockResolvedValueOnce({
        ok: true,
        data: { changed: true, previousStatus: 'pending', status: 'confirmed' },
      })
      .mockRejectedValueOnce(new Error('postgres connection reset'));

    await expect(bulkConfirmOrdersAction({ orderIds: [1, 2] })).rejects.toThrow(
      'postgres connection reset',
    );
    expect(updateTag.mock.calls).toEqual([['orders'], ['dashboard']]);
  });

  it('updates tracking number cleanly via updateOrderTrackingAction without calling confirmOrder', async () => {
    getSession.mockResolvedValue(staffSession(['admin.orders.write']));
    orders.updateTrackingNumber.mockResolvedValueOnce({
      ok: true,
      data: { changed: true, trackingNumber: 'AWB-777' },
    });

    const result = await updateOrderTrackingAction({ orderId: 7, trackingNumber: '  AWB-777  ' });

    expect(result).toEqual({
      ok: true,
      data: { changed: true, trackingNumber: 'AWB-777' },
    });
    expect(orders.updateTrackingNumber).toHaveBeenCalledWith(
      {
        kind: 'staff',
        userId: 42,
        permissionCodes: ['admin.orders.write'],
        activeRoleIds: [],
      },
      7,
      'AWB-777',
    );
    expect(orders.confirmOrder).not.toHaveBeenCalled();
    expect(orders.changeStatus).not.toHaveBeenCalled();
    expect(updateTag.mock.calls).toEqual([['orders'], ['dashboard']]);
  });
});

describe('stale Order reads after rejected concurrent changes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockReset();
    orders.changeStatus.mockResolvedValue(undefined);
    orders.confirmOrder.mockResolvedValue({
      ok: true,
      data: { changed: true, previousStatus: 'pending', status: 'confirmed' },
    });
    orders.changePaymentStatus.mockResolvedValue(undefined);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  it('expires cached reads when the persisted status rejects a stale target', async () => {
    getSession.mockResolvedValue(staffSession(['admin.orders.write']));
    orders.changeStatus.mockRejectedValueOnce(
      new InvalidOrderStatusTransitionError('cancelled', 'processing', []),
    );

    const result = await updateOrderStatusAction(7, { status: 'processing' });

    expect(result).toEqual({
      success: false,
      error: 'Invalid status transition from cancelled to processing. Allowed: none.',
    });
    expect(updateTag.mock.calls).toEqual([['orders'], ['dashboard']]);
  });

  it('expires cached reads when the persisted payment rejects a stale target', async () => {
    getSession.mockResolvedValue(staffSession(['admin.orders.write']));
    orders.changePaymentStatus.mockRejectedValueOnce(
      new InvalidPaymentStatusTransitionError('refunded', 'paid', []),
    );

    const result = await updateOrderPaymentStatusAction(7, 'paid');

    expect(result).toEqual({
      success: false,
      error: 'Invalid payment status transition from refunded to paid. Allowed: none.',
    });
    expect(updateTag.mock.calls).toEqual([['orders'], ['dashboard']]);
  });
});
