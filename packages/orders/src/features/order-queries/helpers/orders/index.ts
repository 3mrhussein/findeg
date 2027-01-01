import {
  DEFAULT_CURRENCY,
  LIVE_ORDER_STATUSES,
  type CurrencyCode,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from '@findeg/domain';
import { getUsersByIds } from '@findeg/identity';
import {
  generateOrderReference,
  orderItems,
  orders,
  type Order as DbOrder,
  type OrderItem as DbOrderItem,
} from '@findeg/db/schema/orders';
import type { ID } from '@findeg/db/types';
import { and, count as sqlCount, desc, eq, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import {
  resolveOrderDatabase,
  resolveOrderExecutor,
  withOrderTransaction,
  type OrderReadExecutor,
  type OrderTransaction,
} from '../../../../helpers/database';

export type OrderRow = DbOrder & { customerName?: string; customerEmail?: string };
export type OrderItemRow = DbOrderItem;

export interface OrderWithItems {
  order: OrderRow;
  items: OrderItemRow[];
}

export interface OrderFiltersInput {
  status?: OrderStatus;
  paymentStatus?: PaymentStatus;
  userId?: ID;
  startDate?: Date;
  endDate?: Date;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface OrderCountByStatus {
  status: OrderStatus;
  count: number;
}

export { generateOrderReference };

const ALLOWED_MUTABLE_ORDER_COLUMNS = new Set(['trackingNumber', 'adminNotes', 'updatedAt']);

export function assertMutableOrderColumns(update: Record<string, unknown>): void {
  for (const key of Object.keys(update)) {
    if (!ALLOWED_MUTABLE_ORDER_COLUMNS.has(key)) {
      throw new Error(`Cannot update frozen order snapshot column: ${key}`);
    }
  }
}

function hydrateCustomerFields(
  order: DbOrder,
  usersById: Map<number, { firstName: string | null; lastName: string | null; email: string }>,
): OrderRow {
  const user = order.userId !== null ? usersById.get(order.userId) : undefined;
  const fullNameFromAddress =
    typeof order.shippingAddressSnapshot?.fullName === 'string'
      ? order.shippingAddressSnapshot.fullName
      : '';
  const customerName =
    (user
      ? [user.firstName, user.lastName].filter(Boolean).join(' ').trim()
      : fullNameFromAddress) || 'Guest';

  return {
    ...order,
    customerName,
    customerEmail: user?.email ?? order.guestEmail ?? undefined,
  };
}

/**
 * Fetches an order by ID with customer identity (via `@findeg/identity`) and items.
 */
export async function getById(
  id: ID | string,
  executor?: OrderReadExecutor,
): Promise<OrderWithItems | null> {
  const exec = await resolveOrderExecutor(executor);
  const numericId = Number(id);
  const orderRows = await exec.select().from(orders).where(eq(orders.id, numericId)).limit(1);
  const order = orderRows.at(0);
  if (!order) return null;

  const [itemsResult, users] = await Promise.all([
    exec.select().from(orderItems).where(eq(orderItems.orderId, numericId)),
    order.userId !== null ? getUsersByIds(exec, [order.userId]) : Promise.resolve([]),
  ]);
  const usersById = new Map(users.map((u) => [u.id, u]));

  return {
    order: hydrateCustomerFields(order, usersById),
    items: itemsResult,
  };
}

/**
 * Batch-fetches order references by ID in one query without hydrating items or customer identity.
 */
export async function getReferencesByIds(
  ids: readonly number[],
  executor?: OrderReadExecutor,
): Promise<Map<number, string>> {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) return new Map();

  const exec = await resolveOrderExecutor(executor);
  const rows = await exec
    .select({ id: orders.id, orderReference: orders.orderReference })
    .from(orders)
    .where(inArray(orders.id, uniqueIds));
  return new Map(rows.map((row) => [row.id, row.orderReference]));
}

/**
 * Fetches all orders for a user with batch-loaded items.
 */
export async function getByUserId(
  userId: ID,
  executor?: OrderReadExecutor,
): Promise<OrderWithItems[]> {
  const exec = await resolveOrderExecutor(executor);
  const orderResults = await exec
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.createdAt));

  if (orderResults.length === 0) return [];

  const orderIds = orderResults.map((o) => o.id);
  const itemsResults = await exec
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, orderIds));

  const itemsByOrderId = new Map<number, OrderItemRow[]>();
  for (const item of itemsResults) {
    const group = itemsByOrderId.get(item.orderId) ?? [];
    group.push(item);
    itemsByOrderId.set(item.orderId, group);
  }

  return orderResults.map((order) => ({
    order,
    items: itemsByOrderId.get(order.id) ?? [],
  }));
}

/**
 * Checks whether a user has purchased a specific product (live order statuses only).
 */
export async function hasPurchasedProduct(
  userId: ID,
  productId: ID,
  executor?: OrderReadExecutor,
): Promise<boolean> {
  const exec = await resolveOrderExecutor(executor);
  const rows = await exec
    .select({ id: orderItems.id })
    .from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .where(
      and(
        eq(orders.userId, userId),
        eq(orderItems.productId, productId),
        inArray(orders.status, [...LIVE_ORDER_STATUSES]),
      ),
    )
    .limit(1);

  return rows.length > 0;
}

/**
 * Fetches filtered orders with batch item loading and batch `@findeg/identity` user hydration.
 */
export async function getFiltered(
  filters: OrderFiltersInput,
  executor?: OrderReadExecutor,
): Promise<{
  orders: OrderWithItems[];
  total: number;
}> {
  const exec = await resolveOrderExecutor(executor);
  const conditions = [];

  if (filters.status) conditions.push(eq(orders.status, filters.status));
  if (filters.paymentStatus) conditions.push(eq(orders.paymentStatus, filters.paymentStatus));
  if (filters.userId) conditions.push(eq(orders.userId, filters.userId));
  if (filters.startDate) conditions.push(gte(orders.createdAt, filters.startDate));
  if (filters.endDate) conditions.push(lte(orders.createdAt, filters.endDate));

  if (filters.search) {
    const textMatches = or(
      ilike(orders.orderReference, `%${filters.search}%`),
      ilike(orders.guestEmail, `%${filters.search}%`),
      ilike(orders.trackingNumber, `%${filters.search}%`),
    );
    if (/^\d+$/.test(filters.search)) {
      conditions.push(or(eq(orders.id, Number(filters.search)), textMatches));
    } else {
      conditions.push(textMatches);
    }
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const orderRows = await exec
    .select()
    .from(orders)
    .where(whereClause)
    .orderBy(desc(orders.createdAt))
    .limit(filters.limit ?? 50)
    .offset(filters.offset ?? 0);

  const totalResult = await exec
    .select({ count: sql<number>`cast(count(*) as integer)` })
    .from(orders)
    .where(whereClause);
  const total = totalResult.at(0)?.count ?? 0;

  if (orderRows.length === 0) {
    return { orders: [], total };
  }

  const orderIds = orderRows.map((order) => order.id);
  const userIds = [
    ...new Set(orderRows.flatMap((order) => (order.userId !== null ? [order.userId] : []))),
  ];
  const [itemsResults, users] = await Promise.all([
    exec.select().from(orderItems).where(inArray(orderItems.orderId, orderIds)),
    userIds.length > 0 ? getUsersByIds(exec, userIds) : Promise.resolve([]),
  ]);

  const itemsByOrderId = new Map<number, OrderItemRow[]>();
  for (const item of itemsResults) {
    const group = itemsByOrderId.get(item.orderId) ?? [];
    group.push(item);
    itemsByOrderId.set(item.orderId, group);
  }
  const usersById = new Map(users.map((u) => [u.id, u]));

  return {
    orders: orderRows.map((order) => ({
      order: hydrateCustomerFields(order, usersById),
      items: itemsByOrderId.get(order.id) ?? [],
    })),
    total,
  };
}

export async function getRecent(limit: number = 5): Promise<OrderWithItems[]> {
  const result = await getFiltered({ limit });
  return result.orders;
}

export async function count(
  filters?: OrderFiltersInput,
  executor?: OrderReadExecutor,
): Promise<number> {
  const exec = await resolveOrderExecutor(executor);
  const conditions = [];

  if (filters) {
    if (filters.status) conditions.push(eq(orders.status, filters.status));
    if (filters.userId) conditions.push(eq(orders.userId, filters.userId));
    if (filters.paymentStatus) conditions.push(eq(orders.paymentStatus, filters.paymentStatus));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const result = await exec.select({ value: sqlCount() }).from(orders).where(whereClause);
  return result.at(0)?.value ?? 0;
}

const UNIQUE_VIOLATION = '23505';
const ORDER_REFERENCE_INDEX = 'uq_orders_order_reference';

export function isOrderReferenceConflict(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    const e = current as { code?: unknown; constraint_name?: unknown; constraint?: unknown };
    if (
      e.code === UNIQUE_VIOLATION &&
      (e.constraint_name === ORDER_REFERENCE_INDEX || e.constraint === ORDER_REFERENCE_INDEX)
    ) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export interface CreateOrderInput {
  orderReference?: string;
  userId?: number;
  guestEmail?: string;
  status?: OrderStatus;
  paymentStatus?: PaymentStatus;
  subtotal: string;
  shippingCost: string;
  totalAmount: string;
  currency?: CurrencyCode;
  paymentMethod?: string;
  schoolSupplyListId?: number;
  schoolSupplyListPublicCode?: string;
  schoolSupplyListPublishedAt?: Date;
  businessPartnerId?: number;
  listOfferBasisPoints?: number;
  discountTotal?: string;
  shippingAddressSnapshot?: typeof orders.$inferInsert.shippingAddressSnapshot;
  items?: Array<{
    productId: number;
    variantId?: number;
    stockVariantId?: number;
    unitsPerItem?: number;
    quantity: number;
    uomCode?: string;
    unitPriceSnapshot?: string;
    totalPrice?: string;
    unitPrice?: string;
    discountAmount?: string;
    lineTotal?: string;
    productNameSnapshot?: string;
    productSkuSnapshot?: string;
    variantSkuSnapshot?: string;
    variantSnapshot?: Record<string, unknown>;
    schoolSupplyListItemId?: number;
    isSubstitute?: boolean;
  }>;
}

/**
 * Creates an order with items inside the caller's transaction (or a new one), using savepoints
 * for order-reference collision retries.
 */
export async function create(
  data: CreateOrderInput,
  tx?: OrderTransaction,
): Promise<OrderWithItems> {
  const { items, ...orderData } = data;

  return withOrderTransaction(tx, async (activeTx) => {
    let newOrder: DbOrder | null = null;
    let attempts = 0;
    const maxAttempts = 5;

    while (!newOrder && attempts < maxAttempts) {
      attempts++;
      const candidateReference = data.orderReference ?? generateOrderReference();

      try {
        newOrder = await activeTx.transaction(async (sp) => {
          const rows = await sp
            .insert(orders)
            .values({
              orderReference: candidateReference,
              userId: orderData.userId,
              guestEmail: orderData.guestEmail,
              status: orderData.status ?? 'pending',
              paymentStatus: orderData.paymentStatus ?? 'unpaid',
              subtotal: orderData.subtotal,
              shippingCost: orderData.shippingCost,
              totalAmount: orderData.totalAmount,
              currency: orderData.currency ?? DEFAULT_CURRENCY,
              paymentMethod: (orderData.paymentMethod as PaymentMethod | undefined) ?? null,
              schoolSupplyListId: orderData.schoolSupplyListId,
              schoolSupplyListPublicCode: orderData.schoolSupplyListPublicCode,
              schoolSupplyListPublishedAt: orderData.schoolSupplyListPublishedAt,
              businessPartnerId: orderData.businessPartnerId,
              listOfferBasisPoints: orderData.listOfferBasisPoints,
              discountTotal: orderData.discountTotal,
              shippingAddressSnapshot: orderData.shippingAddressSnapshot ?? null,
            })
            .returning();
          const inserted = rows.at(0);
          if (!inserted) throw new Error('Failed to insert orders.orders row');
          return inserted;
        });
      } catch (err: unknown) {
        if (!data.orderReference && attempts < maxAttempts && isOrderReferenceConflict(err)) {
          continue;
        }
        throw err;
      }
    }

    if (!newOrder) {
      throw new Error('Failed to create order: reference collision retry limit reached');
    }

    let newItems: OrderItemRow[] = [];
    if (items && items.length > 0) {
      const insertedOrderId = newOrder.id;
      newItems = await activeTx
        .insert(orderItems)
        .values(
          items.map((item) => ({
            orderId: insertedOrderId,
            productId: item.productId,
            variantId: item.variantId,
            stockVariantId: item.stockVariantId ?? item.variantId,
            unitsPerItem: item.unitsPerItem ?? 1,
            quantity: item.quantity,
            unitPriceSnapshot: item.unitPriceSnapshot,
            totalPrice: item.totalPrice,
            unitPrice: item.unitPrice,
            discountAmount: item.discountAmount,
            lineTotal: item.lineTotal,
            productNameSnapshot: item.productNameSnapshot,
            productSkuSnapshot: item.productSkuSnapshot,
            variantSkuSnapshot: item.variantSkuSnapshot,
            variantSnapshot: item.variantSnapshot,
            schoolSupplyListItemId: item.schoolSupplyListItemId,
            isSubstitute: item.isSubstitute,
          })),
        )
        .returning();
    }

    return {
      order: newOrder,
      items: newItems,
    };
  });
}

export async function updateOrder(
  id: ID | string,
  data: Partial<typeof orders.$inferInsert>,
  tx?: OrderTransaction,
): Promise<void> {
  assertMutableOrderColumns(data);
  const exec = tx ?? (await resolveOrderDatabase());
  await exec
    .update(orders)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(orders.id, Number(id)));
}

export async function getOrdersCountByStatus(
  executor?: OrderReadExecutor,
): Promise<OrderCountByStatus[]> {
  const exec = await resolveOrderExecutor(executor);
  const counts = await exec
    .select({
      status: orders.status,
      count: sql<number>`cast(count(*) as integer)`,
    })
    .from(orders)
    .groupBy(orders.status);

  return counts;
}

export async function getTotalRevenue(
  startDate?: Date,
  endDate?: Date,
  executor?: OrderReadExecutor,
): Promise<number> {
  const exec = await resolveOrderExecutor(executor);
  const conditions = [];
  if (startDate) conditions.push(gte(orders.createdAt, startDate));
  if (endDate) conditions.push(lte(orders.createdAt, endDate));

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const result = await exec
    .select({ total: sql<string>`COALESCE(SUM(${orders.totalAmount}), 0)` })
    .from(orders)
    .where(whereClause);

  return Number(result.at(0)?.total ?? 0);
}
