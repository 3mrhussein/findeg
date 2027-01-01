import { eq } from 'drizzle-orm';
import { orders } from '@findeg/db/schema/orders';
import {
  changeOrderStatus,
  changePaymentStatus,
  isNotifiedOrderStatus,
  moneyFromDecimal,
  ORDER_STATUS_TRANSITIONS,
  refundOrder,
} from '@findeg/domain';
import { assertInvariant, err, ok } from '@findeg/domain-errors';
import { getOrderPaymentStatus } from '@findeg/payments';
import { audit, outbox } from '@findeg/platform';
import { ORDER_STATUS_KIND, orderStatusId } from '../order-events';
import {
  InvalidOrderStatusTransitionError,
  mapOrderRuleError,
  OrderNotFoundError,
} from '../order-errors';
import { assertCanWriteOrders, canWriteOrders, type OrderStaffActor } from '../write-permission';
import { orderStatusUpdateSchema, paymentStatusSchema } from '../input-schemas/helpers';
import type { OrderStatusUpdate } from '../input-schemas';
import { positiveId } from '../validation';
import type { OrderContext, Orders } from '../../types';

const loadInventory = () => import('@findeg/inventory');

/** Staff commands that change an Order's status, tracking number, refund it, or change its payment status. */
export function createOrderStatusChanges({
  database,
  now,
}: OrderContext): Pick<
  Orders,
  'changeStatus' | 'updateTrackingNumber' | 'refund' | 'changePaymentStatus'
> {
  async function applyStatusChange(
    actor: OrderStaffActor,
    id: number,
    input: OrderStatusUpdate,
    isRefund = false,
  ) {
    assertCanWriteOrders(actor);
    positiveId.parse(id);
    const update = orderStatusUpdateSchema.parse(input);
    const db = await database();
    return db.transaction(async (tx) => {
      const order = (await tx.select().from(orders).where(eq(orders.id, id)).for('update')).at(0);
      if (!order) throw new OrderNotFoundError(id);
      const currentPaymentStatus = await getOrderPaymentStatus(tx, {
        orderId: order.id,
        orderStatus: order.status,
        orderTotalPiasters: moneyFromDecimal(order.totalAmount),
        legacyPaymentStatus: order.paymentStatus,
      });
      const mappedPaymentStatus =
        currentPaymentStatus.status === 'unpaid' ||
        currentPaymentStatus.status === 'paid' ||
        currentPaymentStatus.status === 'refunded'
          ? currentPaymentStatus.status
          : order.paymentStatus;
      const effectiveOrder = { ...order, paymentStatus: mappedPaymentStatus };
      let progress;
      let transitionError: Error | undefined;
      if (!isRefund && update.status === 'confirmed') {
        transitionError = new InvalidOrderStatusTransitionError(
          order.status,
          'confirmed',
          [...ORDER_STATUS_TRANSITIONS[order.status]].filter((target) => target !== 'confirmed'),
          'Order confirmation must use confirmOrder',
        );
      } else {
        try {
          progress = isRefund
            ? refundOrder(effectiveOrder)
            : changeOrderStatus(effectiveOrder, update.status, update);
        } catch (error) {
          const mapped = mapOrderRuleError(error, effectiveOrder, update.status);
          transitionError = mapped instanceof Error ? mapped : new Error(String(mapped));
        }
      }
      if (transitionError) throw transitionError;
      assertInvariant(progress, 'Expected order progress transition result');
      if (!progress.changed)
        return { changed: false, previousStatus: order.status, status: order.status };
      if (progress.stockSettlement === 'consume') {
        const { consumeOrderStock } = await loadInventory();
        await consumeOrderStock(id, tx);
      } else if (progress.stockSettlement === 'release') {
        const { releaseOrderStock } = await loadInventory();
        await releaseOrderStock(id, tx);
      }
      const oldValues: Record<string, unknown> = { status: order.status };
      const newValues: Record<string, unknown> = { status: update.status };
      if (progress.paymentStatus !== order.paymentStatus) {
        oldValues.paymentStatus = order.paymentStatus;
        newValues.paymentStatus = progress.paymentStatus;
      }
      const changedAt = now();
      const fields: Partial<typeof orders.$inferInsert> = {
        status: progress.status,
        paymentStatus: progress.paymentStatus,
        updatedAt: changedAt,
      };
      for (const key of ['trackingNumber', 'adminNotes'] as const) {
        if (update[key] !== undefined) {
          fields[key] = update[key];
          if (update[key] !== order[key]) {
            oldValues[key] = order[key];
            newValues[key] = update[key];
          }
        }
      }
      await tx.update(orders).set(fields).where(eq(orders.id, id));
      if (isNotifiedOrderStatus(update.status)) {
        await outbox.enqueue(tx, {
          id: orderStatusId(order.orderReference, update.status),
          kind: ORDER_STATUS_KIND,
          payload: {
            orderId: id,
            status: update.status,
          },
        });
      }
      await audit.record(tx, {
        adminUserId: actor.userId,
        entityType: 'order',
        entityId: String(id),
        action: update.status === 'refunded' ? 'refund' : 'update_status',
        oldValues,
        newValues,
        createdAt: changedAt,
      });
      return { changed: true, previousStatus: order.status, status: update.status };
    });
  }

  return {
    async changeStatus(actor, id, input) {
      return applyStatusChange(actor, id, input);
    },
    async updateTrackingNumber(actor, id, trackingNumber) {
      if (!canWriteOrders(actor)) {
        return err('ORDERS_NOT_AUTHORIZED');
      }
      if (!positiveId.safeParse(id).success) {
        return err('ORDERS_INVALID_ORDER_ID', { orderId: id });
      }
      const normalized = trackingNumber.trim();
      if (!normalized || normalized.length > 120) {
        return err('ORDERS_INVALID_TRACKING_NUMBER');
      }
      const db = await database();
      return db.transaction(async (tx) => {
        const order = (await tx.select().from(orders).where(eq(orders.id, id)).for('update')).at(0);
        if (!order) {
          return err('ORDERS_NOT_FOUND', { orderId: id });
        }
        if (order.trackingNumber === normalized) {
          return ok({ changed: false, trackingNumber: order.trackingNumber });
        }
        const changedAt = now();
        await tx
          .update(orders)
          .set({ trackingNumber: normalized, updatedAt: changedAt })
          .where(eq(orders.id, id));
        await audit.record(tx, {
          adminUserId: actor.userId,
          entityType: 'order',
          entityId: String(id),
          action: 'update_tracking_number',
          oldValues: { trackingNumber: order.trackingNumber },
          newValues: { trackingNumber: normalized },
          createdAt: changedAt,
        });
        return ok({ changed: true, trackingNumber: normalized });
      });
    },
    async refund(actor, id) {
      return applyStatusChange(actor, id, { status: 'refunded' }, true);
    },
    async changePaymentStatus(actor, id, input) {
      assertCanWriteOrders(actor);
      positiveId.parse(id);
      const status = paymentStatusSchema.parse(input);
      const db = await database();
      return db.transaction(async (tx) => {
        const order = (await tx.select().from(orders).where(eq(orders.id, id)).for('update')).at(0);
        if (!order) throw new OrderNotFoundError(id);
        let progress;
        try {
          progress = changePaymentStatus(order, status);
        } catch (error) {
          throw mapOrderRuleError(error, order, undefined, status);
        }
        if (!progress.changed)
          return { changed: false, previousStatus: order.paymentStatus, status };
        const changedAt = now();
        await tx
          .update(orders)
          .set({ paymentStatus: status, updatedAt: changedAt })
          .where(eq(orders.id, id));
        await audit.record(tx, {
          adminUserId: actor.userId,
          entityType: 'order',
          entityId: String(id),
          action: 'update_payment_status',
          oldValues: { paymentStatus: order.paymentStatus },
          newValues: { paymentStatus: status },
          createdAt: changedAt,
        });
        return { changed: true, previousStatus: order.paymentStatus, status };
      });
    },
  };
}
