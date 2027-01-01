import { describe, expect, it, vi } from 'vitest';
import {
  getLanguageBreakdown,
  getLowCTRSearches,
  getMetrics,
  getTopSearches,
  getZeroResultSearches,
  record,
} from '../index';
import type { PlatformExecutor } from '../../../types';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const method of ['from', 'where', 'groupBy', 'having', 'orderBy', 'limit']) {
    chain[method] = vi.fn().mockReturnValue(chain);
  }
  chain.then = (onFulfilled: (v: unknown) => unknown, onRejected: (e: unknown) => unknown) =>
    Promise.resolve(rows).then(onFulfilled, onRejected);
  return chain;
}

describe('platform searchLogs', () => {
  it('records a search event and truncates query text to 255 characters', async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    const insert = vi.fn().mockReturnValue({ values });
    const exec = { insert } as unknown as PlatformExecutor;

    await record(
      {
        query: 'a'.repeat(300),
        locale: 'en',
        resultsCount: 4,
        userId: 12,
        sessionId: 'sess-1',
      },
      exec,
    );

    expect(values).toHaveBeenCalledWith({
      query: 'a'.repeat(255),
      locale: 'en',
      resultsCount: 4,
      userId: 12,
      sessionId: 'sess-1',
    });

    await record({ query: 'pen', locale: 'ar', resultsCount: 0, sessionId: '' }, exec);
    expect(values).toHaveBeenLastCalledWith({
      query: 'pen',
      locale: 'ar',
      resultsCount: 0,
      userId: null,
      sessionId: null,
    });
  });

  it('computes metrics with and without rows and date filter', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(
          makeSelectChain([{ total: 10, zeroResults: 2, avgResults: 3.5, clicks: 4 }]),
        )
        .mockReturnValueOnce(makeSelectChain([])),
    } as unknown as PlatformExecutor;

    expect(await getMetrics(7, exec)).toEqual({
      totalSearches: 10,
      zeroResultsCount: 2,
      zeroResultsRate: 20,
      avgResultsPerSearch: 3.5,
      clickThroughRate: 40,
    });
    expect(await getMetrics(undefined, exec)).toEqual({
      totalSearches: 0,
      zeroResultsCount: 0,
      zeroResultsRate: 0,
      avgResultsPerSearch: 0,
      clickThroughRate: 0,
    });
  });

  it('maps top searches including zero-count guard', async () => {
    const exec = {
      select: vi.fn().mockReturnValueOnce(
        makeSelectChain([
          { query: 'pen', count: 4, avgResults: 2.5, clicks: 1 },
          { query: 'empty', count: 0, avgResults: 0, clicks: 0 },
        ]),
      ),
    } as unknown as PlatformExecutor;

    expect(await getTopSearches(30, 10, exec)).toEqual([
      { rank: 1, query: 'pen', count: 4, avgResults: 2.5, clickRate: 25 },
      { rank: 2, query: 'empty', count: 0, avgResults: 0, clickRate: 0 },
    ]);
    expect(
      await getTopSearches(undefined, undefined, {
        select: vi.fn().mockReturnValueOnce(makeSelectChain([])),
      } as unknown as PlatformExecutor),
    ).toEqual([]);
  });

  it('maps zero-result searches with and without days window', async () => {
    const ts = '2027-01-01T12:00:00.000Z';
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(
          makeSelectChain([{ query: 'zzz', count: 3, lastSearchedAt: ts, locale: 'en' }]),
        )
        .mockReturnValueOnce(makeSelectChain([])),
    } as unknown as PlatformExecutor;

    expect(await getZeroResultSearches(14, 5, exec)).toEqual([
      { query: 'zzz', count: 3, lastSearchedAt: new Date(ts), locale: 'en' },
    ]);
    expect(await getZeroResultSearches(undefined, undefined, exec)).toEqual([]);
  });

  it('filters low CTR searches under 10% and guards zero impressions', async () => {
    const exec = {
      select: vi.fn().mockReturnValueOnce(
        makeSelectChain([
          { query: 'bad', impressions: 20, clicks: 1 },
          { query: 'good', impressions: 10, clicks: 2 },
          { query: 'zero', impressions: 0, clicks: 0 },
        ]),
      ),
    } as unknown as PlatformExecutor;

    expect(await getLowCTRSearches(7, 5, 10, exec)).toEqual([
      { query: 'bad', impressions: 20, clicks: 1, ctr: 5 },
      { query: 'zero', impressions: 0, clicks: 0, ctr: 0 },
    ]);
    expect(
      await getLowCTRSearches(undefined, undefined, undefined, {
        select: vi.fn().mockReturnValueOnce(makeSelectChain([])),
      } as unknown as PlatformExecutor),
    ).toEqual([]);
  });

  it('computes language breakdown and returns empty array when total is zero', async () => {
    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([{ total: 0 }]))
        .mockReturnValueOnce(makeSelectChain([{ total: 4 }]))
        .mockReturnValueOnce(
          makeSelectChain([
            { locale: 'en', count: 3 },
            { locale: 'ar', count: 1 },
          ]),
        ),
    } as unknown as PlatformExecutor;

    expect(await getLanguageBreakdown(7, exec)).toEqual([]);
    expect(await getLanguageBreakdown(undefined, exec)).toEqual([
      { locale: 'en', count: 3, percentage: 75 },
      { locale: 'ar', count: 1, percentage: 25 },
    ]);
  });
});
