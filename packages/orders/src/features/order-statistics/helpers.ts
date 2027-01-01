import { getProductsByIds } from '@findeg/catalog';
import { orderItems, orders } from '@findeg/db/schema/orders';
import {
  BUSINESS_TIME_ZONE,
  DEFAULT_CURRENCY,
  LIVE_ORDER_STATUSES,
  ORDER_STATUSES,
  moneyFromDecimal,
} from '@findeg/domain';
import { and, count, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { statsOptionsSchema } from '../validation';
import type { OrderContext, Orders } from '../../types';

function zeroCounts<const Values extends readonly string[]>(
  values: Values,
): Record<Values[number], number> {
  return Object.fromEntries(values.map((value) => [value, 0])) as Record<Values[number], number>;
}

function formatDateInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function addCalendarDays(isoDate: string, delta: number): string {
  const [y = 1970, m = 1, d = 1] = isoDate.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + delta));
  return utc.toISOString().slice(0, 10);
}

function buildTrendDates(
  todayIso: string,
  trendDays: number,
  from?: string,
  to?: string,
): string[] {
  const windowStart = addCalendarDays(todayIso, -(trendDays - 1));
  const start = from && from > windowStart ? from : windowStart;
  const end = to && to < todayIso ? to : todayIso;
  if (start > end) return [];
  const dates: string[] = [];
  for (let current = start; current <= end; current = addCalendarDays(current, 1)) {
    dates.push(current);
  }
  return dates;
}

/** Order totals, status counts, revenue trend, and top products in the business time zone. */
export function createOrderStatistics({ database, now }: OrderContext): Pick<Orders, 'getStats'> {
  return {
    async getStats(input = {}) {
      const options = statsOptionsSchema.parse(input);
      const currentInstant = now();
      const instant = currentInstant.toISOString();
      const todayIso = formatDateInTimeZone(currentInstant, BUSINESS_TIME_ZONE);
      const db = await database();
      const from = options.from ? sql`${options.from}::date` : sql`null::date`;
      const to = options.to ? sql`${options.to}::date` : sql`null::date`;
      const range = and(
        options.from
          ? sql`${orders.createdAt} >= ((${from}::timestamp at time zone ${BUSINESS_TIME_ZONE}) at time zone 'UTC')`
          : undefined,
        options.to
          ? sql`${orders.createdAt} < (((${to} + 1)::timestamp at time zone ${BUSINESS_TIME_ZONE}) at time zone 'UTC')`
          : undefined,
      );
      const day = sql`(${orders.createdAt} at time zone 'UTC' at time zone ${BUSINESS_TIME_ZONE})::date`;
      const dayText = sql<string>`(${orders.createdAt} at time zone 'UTC' at time zone ${BUSINESS_TIME_ZONE})::date::text`;
      const today = sql`(${instant}::timestamptz at time zone ${BUSINESS_TIME_ZONE})::date`;
      const liveStatuses = inArray(orders.status, LIVE_ORDER_STATUSES);
      const revenueFilter = options.liveOnly ? sql`filter (where ${liveStatuses})` : sql``;
      const todayRevenueFilter = options.liveOnly
        ? sql`filter (where ${day} = ${today} and ${liveStatuses})`
        : sql`filter (where ${day} = ${today})`;

      return db.transaction(
        async (tx) => {
          const totalRows = await tx
            .select({
              totalOrders: count(),
              revenue: sql<string>`coalesce(sum(${orders.totalAmount}) ${revenueFilter}, 0)::text`,
              todayOrders: sql<number>`count(*) filter (where ${day} = ${today})::int`,
              todayRevenue: sql<string>`coalesce(sum(${orders.totalAmount}) ${todayRevenueFilter}, 0)::text`,
            })
            .from(orders)
            .where(range);
          const totals = totalRows.at(0) ?? {
            totalOrders: 0,
            revenue: '0',
            todayOrders: 0,
            todayRevenue: '0',
          };

          const statuses = await tx
            .select({ status: orders.status, count: count() })
            .from(orders)
            .where(range)
            .groupBy(orders.status);
          const ordersByStatus = zeroCounts(ORDER_STATUSES);
          for (const row of statuses) ordersByStatus[row.status] = row.count;

          const trendDates = buildTrendDates(todayIso, options.trendDays, options.from, options.to);
          const trendRows =
            trendDates.length > 0
              ? await tx
                  .select({
                    date: dayText.as('order_day'),
                    revenue: sql<string>`coalesce(sum(${orders.totalAmount}), 0)::text`,
                  })
                  .from(orders)
                  .where(and(range, options.liveOnly ? liveStatuses : undefined))
                  .groupBy(sql`order_day`)
              : [];
          const revenueByDate = new Map(trendRows.map((row) => [row.date, row.revenue]));

          const topRows = await tx
            .select({
              productId: orderItems.productId,
              sold: sql<number>`sum(${orderItems.quantity})::int`,
              revenue: sql<string>`sum(${orderItems.lineTotal})::text`,
            })
            .from(orderItems)
            .innerJoin(orders, eq(orderItems.orderId, orders.id))
            .where(
              and(
                isNotNull(orderItems.productId),
                range,
                options.liveOnly ? liveStatuses : undefined,
              ),
            )
            .groupBy(orderItems.productId)
            .orderBy(desc(sql`sum(${orderItems.quantity})`), orderItems.productId)
            .limit(options.topProductsLimit);

          const productIds = topRows.flatMap((row) =>
            row.productId !== null ? [row.productId] : [],
          );
          const productRows = productIds.length > 0 ? await getProductsByIds(productIds, tx) : [];
          const productById = new Map(productRows.map((product) => [product.id, product]));

          return {
            currency: DEFAULT_CURRENCY,
            timezone: BUSINESS_TIME_ZONE,
            totalOrders: totals.totalOrders,
            totalRevenue: moneyFromDecimal(totals.revenue),
            todayOrders: totals.todayOrders,
            todayRevenue: moneyFromDecimal(totals.todayRevenue),
            ordersByStatus,
            revenueByPeriod: trendDates.map((date) => ({
              date,
              revenue: moneyFromDecimal(revenueByDate.get(date) ?? '0'),
            })),
            topProducts: topRows.flatMap((row) => {
              if (row.productId === null) return [];
              const product = productById.get(row.productId);
              if (!product) return [];
              return [
                {
                  id: row.productId,
                  name: product.localizedName.en,
                  sold: row.sold,
                  revenue: moneyFromDecimal(row.revenue),
                },
              ];
            }),
          };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      );
    },
  };
}
