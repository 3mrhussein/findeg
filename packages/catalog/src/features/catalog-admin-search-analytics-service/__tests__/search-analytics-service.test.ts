import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminSearchAnalyticsService } from '../index';

const { searchLogs } = vi.hoisted(() => ({
  searchLogs: {
    getMetrics: vi.fn(),
    getTopSearches: vi.fn(),
    getZeroResultSearches: vi.fn(),
    getLowCTRSearches: vi.fn(),
    getLanguageBreakdown: vi.fn(),
  },
}));
vi.mock('../../catalog-search-logs', () => ({ searchLogs }));

describe('AdminSearchAnalyticsService', () => {
  let service: AdminSearchAnalyticsService;
  beforeEach(() => {
    vi.clearAllMocks();
    service = new AdminSearchAnalyticsService();
  });

  it('delegates each report to the analytics queries with the given window', async () => {
    searchLogs.getMetrics.mockResolvedValue({ searches: 1 });
    searchLogs.getTopSearches.mockResolvedValue([{ q: 'pen' }]);
    searchLogs.getZeroResultSearches.mockResolvedValue([{ q: 'x' }]);
    searchLogs.getLowCTRSearches.mockResolvedValue([{ q: 'y' }]);
    searchLogs.getLanguageBreakdown.mockResolvedValue([{ locale: 'ar' }]);

    expect(await service.getMetrics(7)).toEqual({ searches: 1 });
    expect(await service.getTopSearches(7, 5)).toEqual([{ q: 'pen' }]);
    expect(await service.getZeroResultSearches(7, 3)).toEqual([{ q: 'x' }]);
    expect(await service.getLowCTRSearches(7, 3, 20)).toEqual([{ q: 'y' }]);
    expect(await service.getLanguageBreakdown(7)).toEqual([{ locale: 'ar' }]);
    expect(searchLogs.getLowCTRSearches).toHaveBeenCalledWith(7, 3, 20);
  });
});
