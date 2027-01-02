import { and, count, desc, eq, gte, sql } from 'drizzle-orm';
import { searchLogs as searchLogsTable } from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';
import { MAX_SEARCH_LOG_QUERY_LENGTH } from '../../constants';
import type {
  CatalogSearchLogInput,
  LanguageBreakdown,
  LowCTRSearch,
  SearchAnalyticsMetrics,
  TopSearchQuery,
  ZeroResultSearch,
} from '../../types';

export function getStartDate(days?: number, now: Date = new Date()): Date | null {
  if (!days) return null;
  const date = new Date(now.getTime());
  date.setDate(date.getDate() - days);
  return date;
}

/**
 * Appends a PII-free catalog search event to `catalog.search_logs`.
 * Blank queries are skipped; non-blank queries are trimmed and truncated to 255 characters.
 * Zero user or session identifiers are accepted or stored.
 */
export async function logCatalogSearch(
  input: CatalogSearchLogInput,
  executor?: CatalogExecutor,
): Promise<void> {
  const normalizedQuery = input.query.trim();
  if (!normalizedQuery) return;
  const exec = await resolveCatalogExecutor(executor);
  await exec.insert(searchLogsTable).values({
    query: normalizedQuery.slice(0, MAX_SEARCH_LOG_QUERY_LENGTH),
    locale: input.locale,
    resultsCount: input.resultsCount,
  });
}

export async function getMetrics(
  days?: number,
  executor?: CatalogExecutor,
): Promise<SearchAnalyticsMetrics> {
  const exec = await resolveCatalogExecutor(executor);
  const startDate = getStartDate(days);
  const whereClause = startDate ? gte(searchLogsTable.createdAt, startDate) : undefined;

  const rows = await exec
    .select({
      total: sql<number>`count(*)`.mapWith(Number),
      zeroResults:
        sql<number>`count(case when ${searchLogsTable.resultsCount} = 0 then 1 end)`.mapWith(
          Number,
        ),
      avgResults: sql<number>`avg(${searchLogsTable.resultsCount})`.mapWith(Number),
      clicks:
        sql<number>`count(case when ${searchLogsTable.clickedProductId} is not null then 1 end)`.mapWith(
          Number,
        ),
    })
    .from(searchLogsTable)
    .where(whereClause);

  const result = rows.at(0);
  const totalSearches = result?.total ?? 0;
  const zeroResultsCount = result?.zeroResults ?? 0;
  const clicks = result?.clicks ?? 0;

  return {
    totalSearches,
    zeroResultsCount,
    zeroResultsRate: totalSearches > 0 ? (zeroResultsCount / totalSearches) * 100 : 0,
    avgResultsPerSearch: result?.avgResults ?? 0,
    clickThroughRate: totalSearches > 0 ? (clicks / totalSearches) * 100 : 0,
  };
}

export async function getTopSearches(
  days?: number,
  limit: number = 50,
  executor?: CatalogExecutor,
): Promise<TopSearchQuery[]> {
  const exec = await resolveCatalogExecutor(executor);
  const startDate = getStartDate(days);
  const whereClause = startDate ? gte(searchLogsTable.createdAt, startDate) : undefined;

  const results = await exec
    .select({
      query: searchLogsTable.query,
      count: sql<number>`count(*)`.mapWith(Number),
      avgResults: sql<number>`avg(${searchLogsTable.resultsCount})`.mapWith(Number),
      clicks:
        sql<number>`count(case when ${searchLogsTable.clickedProductId} is not null then 1 end)`.mapWith(
          Number,
        ),
    })
    .from(searchLogsTable)
    .where(whereClause)
    .groupBy(searchLogsTable.query)
    .orderBy(desc(sql`count(*)`))
    .limit(limit);

  return results.map((row, index) => ({
    rank: index + 1,
    query: row.query,
    count: row.count,
    avgResults: row.avgResults,
    clickRate: row.count > 0 ? (row.clicks / row.count) * 100 : 0,
  }));
}

export async function getZeroResultSearches(
  days?: number,
  limit: number = 50,
  executor?: CatalogExecutor,
): Promise<ZeroResultSearch[]> {
  const exec = await resolveCatalogExecutor(executor);
  const startDate = getStartDate(days);
  const filters = [eq(searchLogsTable.resultsCount, 0)];
  if (startDate) filters.push(gte(searchLogsTable.createdAt, startDate));

  const results = await exec
    .select({
      query: searchLogsTable.query,
      count: sql<number>`count(*)`.mapWith(Number),
      lastSearchedAt: sql<Date>`max(${searchLogsTable.createdAt})`,
      locale: searchLogsTable.locale,
    })
    .from(searchLogsTable)
    .where(and(...filters))
    .groupBy(searchLogsTable.query, searchLogsTable.locale)
    .orderBy(desc(sql`count(*)`))
    .limit(limit);

  return results.map((row) => ({
    query: row.query,
    count: row.count,
    lastSearchedAt: new Date(row.lastSearchedAt),
    locale: row.locale,
  }));
}

export async function getLowCTRSearches(
  days?: number,
  limit: number = 50,
  minImpressions: number = 10,
  executor?: CatalogExecutor,
): Promise<LowCTRSearch[]> {
  const exec = await resolveCatalogExecutor(executor);
  const startDate = getStartDate(days);
  const whereClause = startDate ? gte(searchLogsTable.createdAt, startDate) : undefined;

  const results = await exec
    .select({
      query: searchLogsTable.query,
      impressions: sql<number>`count(*)`.mapWith(Number),
      clicks:
        sql<number>`count(case when ${searchLogsTable.clickedProductId} is not null then 1 end)`.mapWith(
          Number,
        ),
    })
    .from(searchLogsTable)
    .where(whereClause)
    .groupBy(searchLogsTable.query)
    .having(sql`count(*) >= ${minImpressions}`)
    .orderBy(
      sql`(count(case when ${searchLogsTable.clickedProductId} is not null then 1 end)::float / count(*)) asc`,
    )
    .limit(limit);

  return results
    .map((row) => ({
      query: row.query,
      impressions: row.impressions,
      clicks: row.clicks,
      ctr: row.impressions > 0 ? (row.clicks / row.impressions) * 100 : 0,
    }))
    .filter((entry) => entry.ctr < 10);
}

export async function getLanguageBreakdown(
  days?: number,
  executor?: CatalogExecutor,
): Promise<LanguageBreakdown[]> {
  const exec = await resolveCatalogExecutor(executor);
  const startDate = getStartDate(days);
  const whereClause = startDate ? gte(searchLogsTable.createdAt, startDate) : undefined;

  const totalRows = await exec.select({ total: count() }).from(searchLogsTable).where(whereClause);
  const total = totalRows.at(0)?.total ?? 0;
  if (total === 0) return [];

  const results = await exec
    .select({
      locale: searchLogsTable.locale,
      count: count(),
    })
    .from(searchLogsTable)
    .where(whereClause)
    .groupBy(searchLogsTable.locale);

  return results.map((row) => ({
    locale: row.locale,
    count: row.count,
    percentage: (row.count / total) * 100,
  }));
}

export const searchLogs = {
  record: logCatalogSearch,
  getMetrics,
  getTopSearches,
  getZeroResultSearches,
  getLowCTRSearches,
  getLanguageBreakdown,
};
