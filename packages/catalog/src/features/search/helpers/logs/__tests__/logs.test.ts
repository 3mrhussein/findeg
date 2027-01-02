import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolveCatalogExecutor = vi.hoisted(() => vi.fn());
vi.mock('../../../../../helpers/database', () => ({ resolveCatalogExecutor }));

import {
  getLanguageBreakdown,
  getLowCTRSearches,
  getMetrics,
  getStartDate,
  getTopSearches,
  getZeroResultSearches,
  logCatalogSearch,
  searchLogs,
} from '../index';

function chain(result: unknown) {
  const obj: Record<string, unknown> = {};
  for (const method of ['from', 'where', 'groupBy', 'having', 'orderBy', 'limit', 'values']) {
    obj[method] = vi.fn().mockReturnValue(obj);
  }
  obj.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return obj;
}

describe('catalog searchLogs (PII-free)', () => {
  const insertChain = chain(undefined);
  const exec = {
    insert: vi.fn().mockReturnValue(insertChain),
    select: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    resolveCatalogExecutor.mockResolvedValue(exec);
  });

  it('logs trimmed, truncated queries without userId or sessionId and skips blank queries', async () => {
    await logCatalogSearch({ query: '   ', locale: 'en', resultsCount: 0 });
    expect(exec.insert).not.toHaveBeenCalled();

    const longQuery = `  ${'a'.repeat(300)}  `;
    await logCatalogSearch({ query: longQuery, locale: 'ar', resultsCount: 3 });
    expect(exec.insert).toHaveBeenCalledTimes(1);
    expect(insertChain.values).toHaveBeenCalledWith({
      query: 'a'.repeat(255),
      locale: 'ar',
      resultsCount: 3,
    });
  });

  it('computes analytics metrics, empty defaults, top queries, zero-results, low-CTR, and language breakdown', async () => {
    exec.select.mockReturnValueOnce(
      chain([{ total: 10, zeroResults: 2, avgResults: 4.5, clicks: 1 }]),
    );
    expect(await getMetrics(7)).toEqual({
      totalSearches: 10,
      zeroResultsCount: 2,
      zeroResultsRate: 20,
      avgResultsPerSearch: 4.5,
      clickThroughRate: 10,
    });

    exec.select.mockReturnValueOnce(chain([]));
    expect(await getMetrics()).toEqual({
      totalSearches: 0,
      zeroResultsCount: 0,
      zeroResultsRate: 0,
      avgResultsPerSearch: 0,
      clickThroughRate: 0,
    });

    exec.select.mockReturnValueOnce(
      chain([
        { query: 'pen', count: 4, avgResults: 5, clicks: 2 },
        { query: 'none', count: 0, avgResults: 0, clicks: 0 },
      ]),
    );
    expect(await getTopSearches(30, 5)).toEqual([
      { rank: 1, query: 'pen', count: 4, avgResults: 5, clickRate: 50 },
      { rank: 2, query: 'none', count: 0, avgResults: 0, clickRate: 0 },
    ]);

    const when = new Date('2027-01-01T00:00:00Z');
    exec.select.mockReturnValueOnce(
      chain([{ query: 'unicorn', count: 2, lastSearchedAt: when, locale: 'en' }]),
    );
    expect(await getZeroResultSearches(7, 5)).toEqual([
      { query: 'unicorn', count: 2, lastSearchedAt: when, locale: 'en' },
    ]);

    exec.select.mockReturnValueOnce(
      chain([
        { query: 'miss', impressions: 20, clicks: 1 },
        { query: 'hit', impressions: 20, clicks: 10 },
        { query: 'empty', impressions: 0, clicks: 0 },
      ]),
    );
    expect(await getLowCTRSearches(7, 5, 10)).toEqual([
      { query: 'miss', impressions: 20, clicks: 1, ctr: 5 },
      { query: 'empty', impressions: 0, clicks: 0, ctr: 0 },
    ]);

    exec.select.mockReturnValueOnce(chain([{ total: 0 }]));
    expect(await getLanguageBreakdown(7)).toEqual([]);

    exec.select.mockReturnValueOnce(chain([{ total: 4 }])).mockReturnValueOnce(
      chain([
        { locale: 'en', count: 3 },
        { locale: 'ar', count: 1 },
      ]),
    );
    expect(await getLanguageBreakdown()).toEqual([
      { locale: 'en', count: 3, percentage: 75 },
      { locale: 'ar', count: 1, percentage: 25 },
    ]);

    expect(searchLogs.record).toBe(logCatalogSearch);
  });

  it('derives window start dates from an injected clock without mutating it', () => {
    const fixedNow = new Date('2027-01-15T12:00:00.000Z');
    const start = getStartDate(7, fixedNow);
    expect(start?.toISOString()).toBe('2027-01-08T12:00:00.000Z');
    expect(fixedNow.toISOString()).toBe('2027-01-15T12:00:00.000Z');
    expect(getStartDate(undefined, fixedNow)).toBeNull();
  });
});
