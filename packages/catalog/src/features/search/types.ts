import type { BilingualText, Locale } from '@findeg/domain';
import type { CatalogExecutor } from '../../helpers/database';

export type SearchSort = 'relevance' | 'price_asc' | 'price_desc' | 'newest';

export type SearchMatchRank = 1 | 2 | 3 | 4;

export interface SearchQueryInput {
  readonly query: string;
  readonly locale?: Locale;
  readonly categoryId?: number;
  readonly brandId?: number;
  readonly minPrice?: number;
  readonly maxPrice?: number;
  readonly inStockOnly?: boolean;
  /** Pre-resolved in-stock variant IDs supplied by `@findeg/inventory` at the app seam. */
  readonly inStockVariantIds?: readonly number[];
  readonly sort?: SearchSort;
  readonly limit?: number;
  readonly offset?: number;
}

export interface SearchHit {
  readonly productId: number;
  readonly rank: SearchMatchRank;
}

export interface SearchQueryResult {
  readonly hits: SearchHit[];
  readonly total: number;
}

export interface SearchSuggestInput {
  readonly query: string;
  readonly locale: Locale;
  readonly productLimit?: number;
  readonly categoryLimit?: number;
}

export interface SearchProductSuggestion {
  readonly id: number;
  readonly name: string;
  readonly slug: string | null;
  readonly imageUrl?: string;
}

export interface SearchCategorySuggestion {
  readonly id: number;
  readonly slug: string;
  readonly name: string;
}

export interface SearchSuggestions {
  readonly products: SearchProductSuggestion[];
  readonly categories: SearchCategorySuggestion[];
}

export interface SearchPort {
  search(input: SearchQueryInput): Promise<SearchQueryResult>;
  suggest(input: SearchSuggestInput): Promise<SearchSuggestions>;
}

export interface PostgresSearchPortOptions {
  readonly executor?: CatalogExecutor;
  /** Supplies in-stock variant IDs from `@findeg/inventory` when `inStockOnly` is requested. */
  readonly getInStockVariantIds?: () => Promise<readonly number[]>;
}

export interface ProductSearchFieldsInput {
  readonly localizedName: BilingualText | null | undefined;
  readonly localizedDescription?: BilingualText | null;
  readonly localizedLongDescription?: BilingualText | null;
  readonly skus?: readonly (string | null | undefined)[];
  readonly brandName?: BilingualText | null;
  readonly categoryName?: BilingualText | null;
  readonly variantLabels?: readonly (BilingualText | null | undefined)[];
}

export interface ProductSearchFields {
  readonly searchName: string;
  readonly searchText: string;
}

export interface CatalogSearchLogInput {
  readonly query: string;
  readonly locale: string;
  readonly resultsCount: number;
}

export interface SearchRefreshSummary {
  readonly updatedCount: number;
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
