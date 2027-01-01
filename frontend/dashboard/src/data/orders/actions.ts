/**
 * Order Actions (Dashboard Data Layer)
 *
 * Uses "use server" directive and updateTag() for cache invalidation.
 * Apps own cache invalidation - backend stays pure TypeScript.
 */
'use server';

import { updateTag } from 'next/cache';
import { createOrders } from '@findeg/orders';
import { OrderStatusUpdateSchema, type OrderStatusUpdate } from '@findeg/orders';
import type { OrderStatus, PaymentStatus } from '@findeg/domain/types';
import { getErrorMessage } from '@lib/type-guards';
import { requireOrderWriteActor } from '@lib/order-write-access';

/**
 * Update order status
 *
 * Invalidates: Order detail and lists
 */
export async function updateOrderStatusAction(id: number, input: OrderStatusUpdate) {
  try {
    const actor = await requireOrderWriteActor();
    if (input.status === 'shipped' && !input.trackingNumber?.trim()) {
      return { success: false, error: 'Shipping requires a tracking number.' };
    }
    const orders = createOrders();
    // A rejected transition can reveal state changed by another writer.
    // Expire stale reads even when the authorized command fails.
    if (input.status === 'confirmed') {
      const confirmed = await orders.confirmOrder(actor, id).finally(() => {
        updateTag('orders');
        updateTag('dashboard');
      });
      if (!confirmed.ok) {
        return { success: false, error: confirmed.error.code };
      }
      return { success: true, data: confirmed.data };
    }
    const result = await orders.changeStatus(actor, id, input).finally(() => {
      updateTag('orders');
      updateTag('dashboard');
    });

    return { success: true, data: result };
  } catch (error: unknown) {
    console.error('[updateOrderStatusAction]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Apply one lifecycle target to selected Orders. Every row goes through
 * Orders, preserving transition validation, stock effects and audit logs.
 */
export async function bulkUpdateOrderStatusAction(ids: number[], status: OrderStatus) {
  try {
    const actor = await requireOrderWriteActor();
    if (
      !Array.isArray(ids) ||
      ids.length === 0 ||
      ids.some((id) => !Number.isSafeInteger(id) || id <= 0)
    ) {
      return { success: false, error: 'At least one valid Order ID is required.' };
    }
    const update = OrderStatusUpdateSchema.parse({ status });
    const orders = createOrders();
    const orderRecords = await Promise.all(ids.map((id) => orders.get(id)));
    const refMap = new Map(
      orderRecords.map((o, idx) => [ids[idx], o?.orderReference ?? `#${ids[idx]}`]),
    );

    const settled = await Promise.allSettled(
      ids.map((id) =>
        status === 'confirmed'
          ? orders.confirmOrder(actor, id)
          : orders.changeStatus(actor, id, update),
      ),
    );
    const failures = settled.flatMap((result, index) => {
      const id = ids[index];
      const ref = refMap.get(id) ?? `#${id}`;
      if (result.status === 'rejected') {
        return [{ orderId: id, orderReference: ref, error: getErrorMessage(result.reason) }];
      }
      if ('ok' in result.value && !result.value.ok) {
        return [{ orderId: id, orderReference: ref, error: result.value.error.code }];
      }
      return [];
    });

    updateTag('orders');
    updateTag('dashboard');
    return {
      success: failures.length === 0,
      updatedCount: ids.length - failures.length,
      failures,
      error:
        failures.length > 0
          ? failures.map(({ orderReference, error }) => `${orderReference}: ${error}`).join('; ')
          : undefined,
    };
  } catch (error: unknown) {
    console.error('[bulkUpdateOrderStatusAction]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Update order payment status
 *
 * Invalidates: Order detail and lists
 */
export async function updateOrderPaymentStatusAction(id: number, paymentStatus: PaymentStatus) {
  try {
    const actor = await requireOrderWriteActor();
    const orders = createOrders();
    const result = await orders.changePaymentStatus(actor, id, paymentStatus).finally(() => {
      updateTag('orders');
      updateTag('dashboard');
    });

    return { success: true, data: result };
  } catch (error: unknown) {
    console.error('[updateOrderPaymentStatusAction]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/** Refund the Order and its payment in one audited command. */
export async function refundOrderAction(id: number) {
  try {
    const actor = await requireOrderWriteActor();
    const result = await createOrders()
      .refund(actor, id)
      .finally(() => {
        updateTag('orders');
        updateTag('dashboard');
      });
    return { success: true, data: result };
  } catch (error: unknown) {
    console.error('[refundOrderAction]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Append an internal note to an Order.
 *
 * Invalidates: Order detail
 */
export async function addOrderNoteAction(orderId: number, note: string) {
  try {
    const actor = await requireOrderWriteActor();
    const orders = createOrders();
    const result = await orders.addNote(actor, orderId, note).finally(() => {
      updateTag('orders');
    });

    return { success: true, data: result };
  } catch (error: unknown) {
    console.error('[addOrderNoteAction]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}
