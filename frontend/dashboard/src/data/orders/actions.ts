/**
 * Order Actions (Dashboard Data Layer)
 *
 * Uses "use server" directive and updateTag() for cache invalidation.
 * Apps own cache invalidation - backend stays pure TypeScript.
 */
'use server';

import { updateTag } from 'next/cache';
import { err, ok } from '@findeg/domain-errors';
import { PERMISSION_CODES } from '@findeg/identity';
import { createOrders, OrderStatusUpdateSchema, type OrderStaffActor } from '@findeg/orders';
import type { OrderStatusUpdate } from '@findeg/orders/types';
import type { OrderStatus, PaymentStatus } from '@findeg/domain/types';
import { z } from 'zod';
import { getErrorMessage } from '@lib/type-guards';
import { requireOrderWriteActor } from '@lib/order-write-access';
import { defineAction } from '../_shared/define-action';

const CONFIRM_ORDER_SCHEMA = z.object({
  orderId: z.number().int().positive(),
});

const BULK_CONFIRM_ORDERS_SCHEMA = z.object({
  orderIds: z.array(z.number().int().positive()).min(1),
});

const UPDATE_ORDER_TRACKING_SCHEMA = z.object({
  orderId: z.number().int().positive(),
  trackingNumber: z.string().trim().min(1).max(120),
});

export interface BulkConfirmOrderItemResult {
  orderId: number;
  orderReference: string;
  ok: boolean;
  changed?: boolean;
  error?: {
    code: string;
    details?: Record<string, unknown>;
  };
}

function toOrderStaffActor(actor: {
  readonly userId: number;
  readonly permissionCodes: readonly string[];
  readonly activeRoleIds: readonly string[];
}): OrderStaffActor {
  return {
    kind: 'staff',
    userId: actor.userId,
    permissionCodes: [...actor.permissionCodes],
    activeRoleIds: [...actor.activeRoleIds],
  };
}

/**
 * Confirms a pending Order through `orders.confirmOrder` (reserves stock atomically).
 * Returns typed `Result` including `INVENTORY_INSUFFICIENT_STOCK` shortfalls so Staff
 * can adjust stock and retry, or cancel.
 */
export const confirmOrderAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_ORDERS_WRITE },
  input: CONFIRM_ORDER_SCHEMA,
  handler: async ({ input, actor }) => {
    const confirmed = await createOrders()
      .confirmOrder(toOrderStaffActor(actor), input.orderId)
      .finally(() => {
        updateTag('orders');
        updateTag('dashboard');
      });
    if (!confirmed.ok) {
      return err(confirmed.error.code, confirmed.error.details);
    }
    return ok(confirmed.data);
  },
});

/**
 * Confirms multiple Orders by calling `orders.confirmOrder` once per Order and reporting
 * per-order success or failure (including `INVENTORY_INSUFFICIENT_STOCK` shortfalls).
 */
export const bulkConfirmOrdersAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_ORDERS_WRITE },
  input: BULK_CONFIRM_ORDERS_SCHEMA,
  handler: async ({ input, actor }) => {
    const orders = createOrders();
    const staffActor = toOrderStaffActor(actor);
    const orderRecords = await Promise.all(input.orderIds.map((id) => orders.get(id)));
    const refMap = new Map(
      orderRecords.map((order, idx) => [
        input.orderIds[idx],
        order?.orderReference ?? `#${input.orderIds[idx]}`,
      ]),
    );

    const settled = await Promise.allSettled(
      input.orderIds.map((orderId) => orders.confirmOrder(staffActor, orderId)),
    );
    const results: BulkConfirmOrderItemResult[] = settled.map((entry, idx) => {
      const orderId = input.orderIds[idx]!;
      const orderReference = refMap.get(orderId) ?? `#${orderId}`;
      if (entry.status === 'rejected') {
        return {
          orderId,
          orderReference,
          ok: false,
          error: {
            code: 'ORDERS_CONFIRM_FAILED',
            details: { message: getErrorMessage(entry.reason) },
          },
        };
      }
      if (!entry.value.ok) {
        return {
          orderId,
          orderReference,
          ok: false,
          error: {
            code: entry.value.error.code,
            details: entry.value.error.details,
          },
        };
      }
      return {
        orderId,
        orderReference,
        ok: true,
        changed: entry.value.data.changed,
      };
    });

    updateTag('orders');
    updateTag('dashboard');
    const succeededCount = results.filter((entry) => entry.ok).length;
    const failedCount = results.length - succeededCount;
    return ok({ succeededCount, failedCount, results });
  },
});

/**
 * Updates an Order's fulfillment tracking number cleanly without invoking status transitions
 * or `confirmOrder`.
 */
export const updateOrderTrackingAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_ORDERS_WRITE },
  input: UPDATE_ORDER_TRACKING_SCHEMA,
  handler: async ({ input, actor }) => {
    const updated = await createOrders()
      .updateTrackingNumber(toOrderStaffActor(actor), input.orderId, input.trackingNumber)
      .finally(() => {
        updateTag('orders');
        updateTag('dashboard');
      });
    if (!updated.ok) {
      return err(updated.error.code, updated.error.details);
    }
    return ok(updated.data);
  },
});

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
      ids.map((id) => orders.changeStatus(actor, id, update)),
    );
    const failures = settled.flatMap((result, index) => {
      const id = ids[index];
      const ref = refMap.get(id) ?? `#${id}`;
      if (result.status === 'rejected') {
        return [{ orderId: id, orderReference: ref, error: getErrorMessage(result.reason) }];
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
