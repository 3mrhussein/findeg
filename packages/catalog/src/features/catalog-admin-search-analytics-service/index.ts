import { searchLogs } from '../catalog-search-logs';
import { IAdminSearchAnalyticsService } from '../catalog-i-admin-search-analytics-service/types';
import {
  SearchAnalyticsMetrics,
  TopSearchQuery,
  ZeroResultSearch,
  LowCTRSearch,
  LanguageBreakdown,
} from '../catalog-i-admin-search-analytics-repository/types';

export class AdminSearchAnalyticsService implements IAdminSearchAnalyticsService {
  async getMetrics(days?: number): Promise<SearchAnalyticsMetrics> {
    return searchLogs.getMetrics(days);
  }

  async getTopSearches(days?: number, limit?: number): Promise<TopSearchQuery[]> {
    return searchLogs.getTopSearches(days, limit);
  }

  async getZeroResultSearches(days?: number, limit?: number): Promise<ZeroResultSearch[]> {
    return searchLogs.getZeroResultSearches(days, limit);
  }

  async getLowCTRSearches(
    days?: number,
    limit?: number,
    minImpressions?: number,
  ): Promise<LowCTRSearch[]> {
    return searchLogs.getLowCTRSearches(days, limit, minImpressions);
  }

  async getLanguageBreakdown(days?: number): Promise<LanguageBreakdown[]> {
    return searchLogs.getLanguageBreakdown(days);
  }
}
