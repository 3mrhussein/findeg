import { eq } from 'drizzle-orm';
import { orderItems, orders } from '@findeg/db/schema/orders';
import { ORDER_STATUS_TRANSITIONS } from '@findeg/domain';
import { assertInvariant, err, ok } from '@findeg/domain-errors';
import { audit, outbox } from '@findeg/platform';
import { ORDER_CONFIRMED_KIND, orderConfirmedId } from '../order-events';
import { positiveId } from '../validation';
import { canWriteOrders } from '../write-permission';
import type { OrderContext, Orders } from '../../types';

const loadInventory = () => import('@findeg/inventory');

/**
 * Staff confirmation command (ADR-0024). Runs in one transaction:
 * locks the order row, treats already-confirmed as a zero-write idempotent no-op,
 * reserves stock via `inventory.reserve(tx, orderId, lines)`, sets status to `confirmed`,
 * writes the audit entry, and enqueues `order.confirmed` v1 `{ orderId }`.
 */
export function createOrderConfirmation({
  database,
  now,
}: OrderContext): Pick<Orders, 'confirmOrder'> {
  return {
    async confirmOrder(actor, orderId) {
      if (!canWriteOrders(actor)) {
        return err('ORDERS_NOT_AUTHORIZED');
      }
      if (!positiveId.safeParse(orderId).success) {
        return err('ORDERS_INVALID_ORDER_ID', { orderId });
      }
      const db = await database();
      return db.transaction(async (tx) => {
        const order = (
          await tx.select().from(orders).where(eq(orders.id, orderId)).for('update')
        ).at(0);
        if (!order) {
          return err('ORDERS_NOT_FOUND', { orderId });
        }
        if (order.status === 'confirmed') {
          return ok({ changed: false, previousStatus: 'confirmed', status: 'confirmed' });
        }
        if (order.status !== 'pending') {
          return err('ORDERS_INVALID_STATUS_TRANSITION', {
            orderId,
            from: order.status,
            to: 'confirmed',
            allowedTargets: [...ORDER_STATUS_TRANSITIONS[order.status]],
          });
        }

        const items = await tx
          .select({ variantId: orderItems.variantId, quantity: orderItems.quantity })
          .from(orderItems)
          .where(eq(orderItems.orderId, orderId));
        const lines = items.map((item) => {
          assertInvariant(
            item.variantId !== null && item.variantId > 0,
            `Order ${String(orderId)} item is missing variantId`,
          );
          return { variantId: item.variantId, quantity: item.quantity };
        });

        const { reserve } = await loadInventory();
        const reservation = await reserve(tx, orderId, lines);
        if (!reservation.ok) {
          return err('INVENTORY_INSUFFICIENT_STOCK', reservation.error.details);
        }

        const changedAt = now();
        await tx
          .update(orders)
          .set({ status: 'confirmed', updatedAt: changedAt })
          .where(eq(orders.id, orderId));
        await audit.record(tx, {
          adminUserId: actor.userId,
          entityType: 'order',
          entityId: String(orderId),
          action: 'update_status',
          oldValues: { status: order.status },
          newValues: { status: 'confirmed' },
          createdAt: changedAt,
        });
        await outbox.enqueue(tx, {
          id: orderConfirmedId(orderId),
          kind: ORDER_CONFIRMED_KIND,
          payload: { orderId },
        });
        return ok({ changed: true, previousStatus: 'pending', status: 'confirmed' });
      });
    },
  };
}
