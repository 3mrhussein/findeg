import { getProductsByIds, getVariantsByIds } from '@findeg/catalog';
import { getSupplyListItemsByIds, getSupplyListsByIds } from '@findeg/school-lists';
import type { OrderStatus, PaymentStatus } from '@findeg/domain';
import { orderItems, orders } from '@findeg/db/schema/orders';
import { and, asc, eq, gte, inArray, lt, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { OrderReadExecutor } from '../../../../helpers/database';

export interface AttributedOrderFilter {
  readonly businessPartnerId: number;
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
  readonly orderStatuses?: readonly OrderStatus[];
  readonly paymentStatuses?: readonly PaymentStatus[];
}

export interface AttributedOrderRow {
  readonly id: number;
  readonly orderReference: string;
  readonly status: OrderStatus;
  readonly paymentStatus: PaymentStatus;
  readonly acceptedAt: Date;
  readonly schoolSupplyListId: number;
  readonly schoolSupplyListPublicCode: string;
  readonly grossPiasters: bigint;
  readonly discountPiasters: bigint;
  readonly chargedPiasters: bigint;
}

export interface AttributedOrderTotalsRow {
  readonly orderCount: number;
  readonly grossPiasters: bigint;
  readonly discountPiasters: bigint;
  readonly chargedPiasters: bigint;
}

type TranslationMap = { en?: string; ar?: string };

export interface AttributedSalesRow {
  readonly listId: number | null;
  readonly listItemId: number | null;
  readonly variantId: number | null;
  readonly listTitle: TranslationMap | null;
  readonly listItemLabel: TranslationMap | null;
  readonly productName: TranslationMap | null;
  readonly variantLabel: TranslationMap | null;
  readonly productNameSnapshot: string | null;
  readonly variantLabelSnapshot: TranslationMap | null;
  readonly quantity: number;
  readonly chargedPiasters: bigint;
  readonly orderCount: number;
}

const startOfLocalDay = (day: SQL, timeZone: string) =>
  sql`((${day})::timestamp at time zone ${timeZone}::text) at time zone 'UTC'`;

function attributedOrderWhere(filter: AttributedOrderFilter) {
  return and(
    eq(orders.businessPartnerId, filter.businessPartnerId),
    gte(orders.createdAt, startOfLocalDay(sql`${filter.from}::date`, filter.timeZone)),
    lt(orders.createdAt, startOfLocalDay(sql`${filter.to}::date + 1`, filter.timeZone)),
    filter.orderStatuses ? inArray(orders.status, [...filter.orderStatuses]) : undefined,
    filter.paymentStatuses ? inArray(orders.paymentStatus, [...filter.paymentStatuses]) : undefined,
  );
}

const piasters = (amount: SQLWrapper) => sql<string>`(round((${amount}) * 100))::bigint`;
const charged = orders.subtotal;
const gross = sql`${orders.subtotal} + ${orders.discountTotal}`;

const deletedVariantSnapshot = sql<TranslationMap | null>`case when ${orderItems.variantId} is null
  then ${orderItems.variantSnapshot} end`;

/**
 * Lists attributed orders for a business partner inside the date range, oldest first.
 */
export async function listAttributedOrders(
  executor: OrderReadExecutor,
  filter: AttributedOrderFilter,
): Promise<AttributedOrderRow[]> {
  const rows = await executor
    .select({
      id: orders.id,
      orderReference: orders.orderReference,
      status: orders.status,
      paymentStatus: orders.paymentStatus,
      acceptedAt: orders.createdAt,
      schoolSupplyListId: orders.schoolSupplyListId,
      schoolSupplyListPublicCode: orders.schoolSupplyListPublicCode,
      grossPiasters: piasters(gross),
      discountPiasters: piasters(orders.discountTotal),
      chargedPiasters: piasters(charged),
    })
    .from(orders)
    .where(attributedOrderWhere(filter))
    .orderBy(asc(orders.createdAt), asc(orders.id));

  return rows.map((row) => ({
    ...row,
    schoolSupplyListId: row.schoolSupplyListId ?? 0,
    schoolSupplyListPublicCode: row.schoolSupplyListPublicCode ?? '',
    grossPiasters: BigInt(row.grossPiasters),
    discountPiasters: BigInt(row.discountPiasters),
    chargedPiasters: BigInt(row.chargedPiasters),
  }));
}

/**
 * Aggregates count and money totals of attributed orders for a business partner.
 */
export async function getAttributedOrderTotals(
  executor: OrderReadExecutor,
  filter: AttributedOrderFilter,
): Promise<AttributedOrderTotalsRow> {
  const rows = await executor
    .select({
      orderCount: sql<number>`count(*)::int`,
      grossPiasters: sql<string>`coalesce(sum(${piasters(gross)}), 0)`,
      discountPiasters: sql<string>`coalesce(sum(${piasters(orders.discountTotal)}), 0)`,
      chargedPiasters: sql<string>`coalesce(sum(${piasters(charged)}), 0)`,
    })
    .from(orders)
    .where(attributedOrderWhere(filter));
  const row = rows.at(0);
  return {
    orderCount: row?.orderCount ?? 0,
    grossPiasters: BigInt(row?.grossPiasters ?? '0'),
    discountPiasters: BigInt(row?.discountPiasters ?? '0'),
    chargedPiasters: BigInt(row?.chargedPiasters ?? '0'),
  };
}

/**
 * Returns `YYYY-MM` of the business partner's first attributed order in `timeZone`, or `null`.
 */
export async function getFirstAttributedOrderMonth(
  executor: OrderReadExecutor,
  businessPartnerId: number,
  timeZone: string,
): Promise<string | null> {
  const rows = await executor
    .select({
      month: sql<string | null>`to_char(
        (min(${orders.createdAt}) at time zone 'UTC') at time zone ${timeZone}::text, 'YYYY-MM')`,
    })
    .from(orders)
    .where(eq(orders.businessPartnerId, businessPartnerId));
  return rows.at(0)?.month ?? null;
}

/**
 * Groups attributed order lines by list x list item x variant and batch-hydrates display names
 * via `@findeg/school-lists` and `@findeg/catalog` (zero cross-schema JOINs).
 */
export async function listAttributedSalesRows(
  executor: OrderReadExecutor,
  filter: AttributedOrderFilter,
): Promise<AttributedSalesRow[]> {
  const rows = await executor
    .select({
      listId: orders.schoolSupplyListId,
      listItemId: orderItems.schoolSupplyListItemId,
      variantId: orderItems.variantId,
      productId: orderItems.productId,
      productNameSnapshot: sql<string | null>`max(${orderItems.productNameSnapshot})`,
      variantLabelSnapshot: sql<TranslationMap | null>`max(${orderItems.variantSnapshot}::text)::jsonb`,
      quantity: sql<number>`sum(${orderItems.quantity})::int`,
      chargedPiasters: sql<string>`sum(${piasters(orderItems.lineTotal)})`,
      orderCount: sql<number>`count(distinct ${orders.id})::int`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(attributedOrderWhere(filter))
    .groupBy(
      orders.schoolSupplyListId,
      orderItems.schoolSupplyListItemId,
      orderItems.variantId,
      orderItems.productId,
      deletedVariantSnapshot,
    )
    .orderBy(
      asc(orders.schoolSupplyListId),
      asc(orderItems.schoolSupplyListItemId),
      asc(orderItems.variantId),
    );

  if (rows.length === 0) return [];

  const listIds = [...new Set(rows.flatMap((row) => (row.listId !== null ? [row.listId] : [])))];
  const listItemIds = [
    ...new Set(rows.flatMap((row) => (row.listItemId !== null ? [row.listItemId] : []))),
  ];
  const productIds = [
    ...new Set(rows.flatMap((row) => (row.productId !== null ? [row.productId] : []))),
  ];
  const variantIds = [
    ...new Set(rows.flatMap((row) => (row.variantId !== null ? [row.variantId] : []))),
  ];

  const [lists, listItems, products, variants] = await Promise.all([
    listIds.length > 0 ? getSupplyListsByIds(listIds, executor) : Promise.resolve([]),
    listItemIds.length > 0 ? getSupplyListItemsByIds(listItemIds, executor) : Promise.resolve([]),
    productIds.length > 0 ? getProductsByIds(productIds, executor) : Promise.resolve([]),
    variantIds.length > 0 ? getVariantsByIds(variantIds, executor) : Promise.resolve([]),
  ]);

  const listById = new Map(lists.map((list) => [list.id, list]));
  const listItemById = new Map(listItems.map((item) => [item.id, item]));
  const productById = new Map(products.map((product) => [product.id, product]));
  const variantById = new Map(variants.map((variant) => [variant.id, variant]));

  return rows.map((row) => ({
    listId: row.listId,
    listItemId: row.listItemId,
    variantId: row.variantId,
    listTitle: row.listId !== null ? (listById.get(row.listId)?.localizedTitle ?? null) : null,
    listItemLabel:
      row.listItemId !== null ? (listItemById.get(row.listItemId)?.localizedLabel ?? null) : null,
    productName:
      row.productId !== null ? (productById.get(row.productId)?.localizedName ?? null) : null,
    variantLabel:
      row.variantId !== null ? (variantById.get(row.variantId)?.localizedLabel ?? null) : null,
    productNameSnapshot: row.productNameSnapshot,
    variantLabelSnapshot: row.variantLabelSnapshot,
    quantity: row.quantity,
    chargedPiasters: BigInt(row.chargedPiasters),
    orderCount: row.orderCount,
  }));
}
