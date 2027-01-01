import { and, count, desc, eq, gte, sql } from 'drizzle-orm';
import { searchLogs } from '@findeg/db/schema/platform';
import { resolveExecutor } from '../../helpers';
import type { PlatformExecutor } from '../../types';

export interface SearchLogRecordInput {
  readonly query: string;
  readonly locale: string;
  readonly resultsCount: number;
  readonly userId?: number | null;
  readonly sessionId?: string | null;
}

export interface SearchAnalyticsMetrics {
  totalSearches: number;
  zeroResultsCount: number;
  zeroResultsRate: number;
  avgResultsPerSearch: number;
  clickThroughRate: number;
}

export interface TopSearchQuery {
  rank: number;
  query: string;
  count: number;
  avgResults: number;
  clickRate: number;
}

export interface ZeroResultSearch {
  query: string;
  count: number;
  lastSearchedAt: Date;
  locale: string;
}

export interface LowCTRSearch {
  query: string;
  impressions: number;
  clicks: number;
  ctr: number;
}

export interface LanguageBreakdown {
  locale: string;
  count: number;
  percentage: number;
}

function getStartDate(days?: number): Date | null {
  if (!days) return null;
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
}

/**
 * Appends a catalog search event to `platform.search_logs`.
 * Truncates `query` to 255 characters to bound log row size.
 */
export async function record(
  input: SearchLogRecordInput,
  executor?: PlatformExecutor,
): Promise<void> {
  const exec = await resolveExecutor(executor);
  const { query, locale, resultsCount, userId, sessionId } = input;
  await exec.insert(searchLogs).values({
    query: query.substring(0, 255),
    locale,
    resultsCount,
    userId: userId ?? null,
    sessionId: sessionId || null,
  });
}

/**
 * Aggregates volume, zero-result rate, average result count, and CTR over `platform.search_logs`.
 */
export async function getMetrics(
  days?: number,
  executor?: PlatformExecutor,
): Promise<SearchAnalyticsMetrics> {
  const exec = await resolveExecutor(executor);
  const startDate = getStartDate(days);
  const whereClause = startDate ? gte(searchLogs.createdAt, startDate) : undefined;

  const rows = await exec
    .select({
      total: sql<number>`count(*)`.mapWith(Number),
      zeroResults: sql<number>`count(case when ${searchLogs.resultsCount} = 0 then 1 end)`.mapWith(
        Number,
      ),
      avgResults: sql<number>`avg(${searchLogs.resultsCount})`.mapWith(Number),
      clicks:
        sql<number>`count(case when ${searchLogs.clickedProductId} is not null then 1 end)`.mapWith(
          Number,
        ),
    })
    .from(searchLogs)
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

/**
 * Returns the most frequent search queries ranked descending by count.
 */
export async function getTopSearches(
  days?: number,
  limit: number = 50,
  executor?: PlatformExecutor,
): Promise<TopSearchQuery[]> {
  const exec = await resolveExecutor(executor);
  const startDate = getStartDate(days);
  const whereClause = startDate ? gte(searchLogs.createdAt, startDate) : undefined;

  const results = await exec
    .select({
      query: searchLogs.query,
      count: sql<number>`count(*)`.mapWith(Number),
      avgResults: sql<number>`avg(${searchLogs.resultsCount})`.mapWith(Number),
      clicks:
        sql<number>`count(case when ${searchLogs.clickedProductId} is not null then 1 end)`.mapWith(
          Number,
        ),
    })
    .from(searchLogs)
    .where(whereClause)
    .groupBy(searchLogs.query)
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

/**
 * Returns queries that yielded zero results, grouped by query text and locale.
 */
export async function getZeroResultSearches(
  days?: number,
  limit: number = 50,
  executor?: PlatformExecutor,
): Promise<ZeroResultSearch[]> {
  const exec = await resolveExecutor(executor);
  const startDate = getStartDate(days);
  const filters = [eq(searchLogs.resultsCount, 0)];
  if (startDate) filters.push(gte(searchLogs.createdAt, startDate));

  const results = await exec
    .select({
      query: searchLogs.query,
      count: sql<number>`count(*)`.mapWith(Number),
      lastSearchedAt: sql<Date>`max(${searchLogs.createdAt})`,
      locale: searchLogs.locale,
    })
    .from(searchLogs)
    .where(and(...filters))
    .groupBy(searchLogs.query, searchLogs.locale)
    .orderBy(desc(sql`count(*)`))
    .limit(limit);

  return results.map((row) => ({
    query: row.query,
    count: row.count,
    lastSearchedAt: new Date(row.lastSearchedAt),
    locale: row.locale,
  }));
}

/**
 * Returns high-impression queries whose click-through rate is below 10%.
 */
export async function getLowCTRSearches(
  days?: number,
  limit: number = 50,
  minImpressions: number = 10,
  executor?: PlatformExecutor,
): Promise<LowCTRSearch[]> {
  const exec = await resolveExecutor(executor);
  const startDate = getStartDate(days);
  const whereClause = startDate ? gte(searchLogs.createdAt, startDate) : undefined;

  const results = await exec
    .select({
      query: searchLogs.query,
      impressions: sql<number>`count(*)`.mapWith(Number),
      clicks:
        sql<number>`count(case when ${searchLogs.clickedProductId} is not null then 1 end)`.mapWith(
          Number,
        ),
    })
    .from(searchLogs)
    .where(whereClause)
    .groupBy(searchLogs.query)
    .having(sql`count(*) >= ${minImpressions}`)
    .orderBy(
      sql`(count(case when ${searchLogs.clickedProductId} is not null then 1 end)::float / count(*)) asc`,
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

/**
 * Returns the share of recorded searches broken down by locale.
 */
export async function getLanguageBreakdown(
  days?: number,
  executor?: PlatformExecutor,
): Promise<LanguageBreakdown[]> {
  const exec = await resolveExecutor(executor);
  const startDate = getStartDate(days);
  const whereClause = startDate ? gte(searchLogs.createdAt, startDate) : undefined;

  const totalRows = await exec.select({ total: count() }).from(searchLogs).where(whereClause);
  const total = totalRows.at(0)?.total ?? 0;
  if (total === 0) return [];

  const results = await exec
    .select({
      locale: searchLogs.locale,
      count: count(),
    })
    .from(searchLogs)
    .where(whereClause)
    .groupBy(searchLogs.locale);

  return results.map((row) => ({
    locale: row.locale,
    count: row.count,
    percentage: (row.count / total) * 100,
  }));
}
