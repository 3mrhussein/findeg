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
          .select({
            variantId: orderItems.variantId,
            stockVariantId: orderItems.stockVariantId,
            unitsPerItem: orderItems.unitsPerItem,
            quantity: orderItems.quantity,
          })
          .from(orderItems)
          .where(eq(orderItems.orderId, orderId));

        // Aggregate frozen base-unit demand per stockVariantId (zero catalog reads at confirmation).
        const requestedByStockVariant = new Map<number, number>();
        const lineVariantsByStockVariant = new Map<number, number[]>();
        for (const item of items) {
          const lineVariantId = item.variantId;
          assertInvariant(
            lineVariantId !== null && lineVariantId > 0,
            `Order ${String(orderId)} item is missing variantId`,
          );
          const stockVariantId = item.stockVariantId ?? lineVariantId;
          const unitsPerItem = item.unitsPerItem;
          assertInvariant(
            Number.isInteger(unitsPerItem) && unitsPerItem >= 1,
            `Order ${String(orderId)} item has invalid unitsPerItem`,
          );
          requestedByStockVariant.set(
            stockVariantId,
            (requestedByStockVariant.get(stockVariantId) ?? 0) + item.quantity * unitsPerItem,
          );
          const affected = lineVariantsByStockVariant.get(stockVariantId) ?? [];
          if (!affected.includes(lineVariantId)) affected.push(lineVariantId);
          lineVariantsByStockVariant.set(stockVariantId, affected);
        }
        const lines = [...requestedByStockVariant.entries()]
          .sort(([a], [b]) => a - b)
          .map(([variantId, quantity]) => ({ variantId, quantity }));

        const { reserve } = await loadInventory();
        const reservation = await reserve(tx, orderId, lines);
        if (!reservation.ok) {
          const rawShortfalls = Array.isArray(reservation.error.details?.shortfalls)
            ? (reservation.error.details.shortfalls as Array<{
                variantId: number;
                requested: number;
                available: number;
              }>)
            : [];
          const mappedShortfalls = rawShortfalls.flatMap((shortfall) => {
            const affected = lineVariantsByStockVariant.get(shortfall.variantId) ?? [
              shortfall.variantId,
            ];
            return affected.map((lineVariantId) => ({
              variantId: lineVariantId,
              requested: shortfall.requested,
              available: shortfall.available,
            }));
          });
          return err(
            'INVENTORY_INSUFFICIENT_STOCK',
            rawShortfalls.length > 0
              ? { ...reservation.error.details, shortfalls: mappedShortfalls }
              : reservation.error.details,
          );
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
