import { and, count, desc, eq, gte, ilike, inArray, isNotNull, lte, or } from 'drizzle-orm';
import { orderItems, orders } from '@findeg/db/schema/orders';
import { moneyFromDecimal } from '@findeg/domain';
import { getUsersByIds } from '@findeg/identity';
import { getOrderPaymentStatus, type OrderPaymentStatusResult } from '@findeg/payments';
import { audit } from '@findeg/platform';
import { mapOrder } from '../order-mapping';
import { selectOrderNotes } from '../order-notes';
import { filtersSchema, orderId, positiveId } from '../validation';
import type {
  Order,
  OrderActivityEntry,
  OrderContext,
  OrderDatabase,
  OrderFilters,
  Orders,
  OrderTransaction,
} from '../../types';

type StoredOrder = typeof orders.$inferSelect;

/**
 * Reads derived payment status synchronously inside the caller's transaction via `@findeg/payments`
 * (ADR-0026; zero `orders.payment_view` projection).
 */
export async function readOrderPaymentStatus(
  tx: OrderTransaction,
  order: Pick<StoredOrder, 'id' | 'status' | 'totalAmount' | 'paymentStatus'>,
): Promise<OrderPaymentStatusResult> {
  return getOrderPaymentStatus(tx, {
    orderId: order.id,
    orderStatus: order.status,
    orderTotalPiasters: moneyFromDecimal(order.totalAmount),
    legacyPaymentStatus: order.paymentStatus,
  });
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function filterConditions(filters: OrderFilters) {
  const conditions = [];
  if (filters.status) conditions.push(eq(orders.status, filters.status));
  if (filters.paymentStatus) conditions.push(eq(orders.paymentStatus, filters.paymentStatus));
  if (filters.userId) conditions.push(eq(orders.userId, filters.userId));
  if (filters.startDate) conditions.push(gte(orders.createdAt, filters.startDate));
  if (filters.endDate) conditions.push(lte(orders.createdAt, filters.endDate));
  if (filters.search) {
    const pattern = `%${escapeLike(filters.search)}%`;
    const text = or(
      ilike(orders.orderReference, pattern),
      ilike(orders.guestEmail, pattern),
      ilike(orders.trackingNumber, pattern),
    );
    conditions.push(
      /^\d+$/.test(filters.search) && positiveId.safeParse(Number(filters.search)).success
        ? or(eq(orders.id, Number(filters.search)), text)
        : text,
    );
  }
  return and(...conditions);
}

/** Read-only Order queries: lookups, lists, customer history, and Staff detail view. */
export function createOrderReads({
  database,
}: OrderContext): Pick<
  Orders,
  'get' | 'list' | 'listForCustomer' | 'recent' | 'latestShippingAddress' | 'detail'
> {
  async function load(db: OrderDatabase, orderRows: StoredOrder[]): Promise<Order[]> {
    if (!orderRows.length) return [];
    const orderIds = orderRows.map((row) => row.id);
    const userIds = [
      ...new Set(orderRows.flatMap((row) => (row.userId !== null ? [row.userId] : []))),
    ];
    const [items, users] = await Promise.all([
      db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)),
      userIds.length > 0 ? getUsersByIds(db, userIds) : Promise.resolve([]),
    ]);
    const byOrder = new Map<number, typeof items>();
    for (const item of items) {
      const group = byOrder.get(item.orderId) ?? [];
      group.push(item);
      byOrder.set(item.orderId, group);
    }
    const usersById = new Map(users.map((user) => [user.id, user]));
    return orderRows.map((row) =>
      mapOrder(
        row,
        byOrder.get(row.id) ?? [],
        row.userId !== null ? (usersById.get(row.userId) ?? null) : null,
      ),
    );
  }

  const api = {
    async get(id: number | string): Promise<Order | null> {
      const key = orderId.parse(id);
      const db = await database();
      const rows = await db.select().from(orders).where(eq(orders.id, key)).limit(1);
      return (await load(db, rows)).at(0) ?? null;
    },
    async list(input: OrderFilters = {}) {
      const filters = filtersSchema.parse(input);
      const db = await database();
      const where = filterConditions(filters);
      const rows = await db
        .select()
        .from(orders)
        .where(where)
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(filters.limit ?? 50)
        .offset(filters.offset ?? 0);
      const totalRows = await db.select({ count: count() }).from(orders).where(where);
      return { orders: await load(db, rows), total: totalRows.at(0)?.count ?? 0 };
    },
    async listForCustomer(userId: number) {
      positiveId.parse(userId);
      const db = await database();
      const rows = await db
        .select()
        .from(orders)
        .where(eq(orders.userId, userId))
        .orderBy(desc(orders.createdAt), desc(orders.id));
      return load(db, rows);
    },
    async recent(limit = 5) {
      return (await api.list({ limit })).orders;
    },
    async latestShippingAddress(userId: number) {
      positiveId.parse(userId);
      const db = await database();
      const rows = await db
        .select({ address: orders.shippingAddressSnapshot })
        .from(orders)
        .where(and(eq(orders.userId, userId), isNotNull(orders.shippingAddressSnapshot)))
        .orderBy(desc(orders.createdAt), desc(orders.id))
        .limit(1);
      return rows.at(0)?.address ?? null;
    },
    async detail(id: number | string) {
      const order = await api.get(id);
      if (!order) return null;
      const db = await database();
      const [logs, notes] = await Promise.all([
        audit.listByEntity('order', String(order.id), db),
        selectOrderNotes(db, order.id),
      ]);
      const adminUserIds = [
        ...new Set(logs.flatMap((log) => (log.adminUserId !== null ? [log.adminUserId] : []))),
      ];
      const admins = adminUserIds.length > 0 ? await getUsersByIds(db, adminUserIds) : [];
      const adminById = new Map(admins.map((admin) => [admin.id, admin]));

      const activity: OrderActivityEntry[] = logs.map((log) => {
        const oldValues = (log.oldValues ?? {}) as Record<string, unknown>;
        const newValues = (log.newValues ?? {}) as Record<string, unknown>;
        const key = Object.keys(newValues).find((k) => k in oldValues) ?? Object.keys(oldValues)[0];
        const display = (value: unknown) =>
          typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
            ? String(value)
            : undefined;
        const admin = log.adminUserId !== null ? adminById.get(log.adminUserId) : undefined;
        return {
          id: log.id,
          action: log.action,
          adminId: log.adminUserId ?? undefined,
          adminName: admin
            ? [admin.firstName, admin.lastName].filter(Boolean).join(' ') || undefined
            : undefined,
          oldValue: key ? display(oldValues[key]) : undefined,
          newValue: key ? display(newValues[key]) : undefined,
          oldValues,
          newValues,
          createdAt: log.createdAt,
        };
      });
      return { order, activity, notes };
    },
  };
  return api;
}
