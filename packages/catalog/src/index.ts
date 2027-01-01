/**
 * Public entry point for `@findeg/catalog` (ADR-0022, ADR-0023).
 *
 * Uses explicit named exports only (no wildcard re-exports) and stays
 * connection-free on import: `@findeg/db/connection` is resolved lazily.
 */

// ─── Locale & contracts ───────────────────────────────────────────────────────
export {
  asTranslationMap,
  DEFAULT_LOCALE,
  LocaleSchema,
  parse,
  pick,
  SUPPORTED_LOCALES,
  translationMapBy,
  TranslationMapSchema,
  valid,
  type Locale,
  type TranslationMap,
} from './features/catalog-locale';
export { CACHE_TAGS } from './features/catalog-cache-tags';
export { API_SUCCESS_MESSAGES, DOMAIN_DEFAULTS } from './features/catalog-messages';

// ─── Catalog domain types & accessors ─────────────────────────────────────────
export { getProductDisplayPrice, isNewProduct, type Product } from './features/catalog-product';
export { getVariantAvailableStock, type Variant } from './features/catalog-variant';
export type { Category } from './features/catalog-category';
export type { Brand } from './features/catalog-brand';
export { TagScopeSchema, type Tag, type TagScope } from './features/catalog-tag';
export type { Collection } from './features/catalog-collection';

// ─── DTO schemas & types ──────────────────────────────────────────────────────
export { BrandInputSchema, type BrandInput } from './features/catalog-brand-input';
export { TagInputSchema, type TagInput } from './features/catalog-tag-input';
export { CollectionInputSchema, type CollectionInput } from './features/catalog-collection-input';
export type { CategoryInput } from './features/catalog-category-input';
export type {
  CreateProductWithVariantsInput,
  UpdateProductWithVariantsInput,
} from './features/catalog-variant-input';
export type {
  CatalogHealthStats,
  CategoryProductDistribution,
} from './features/catalog-catalog-health-stats';
export type { ProductFilters } from './features/catalog-product-filters/types';
export type {
  LanguageBreakdown,
  LowCTRSearch,
  SearchAnalyticsMetrics,
  TopSearchQuery,
  ZeroResultSearch,
} from './features/catalog-i-admin-search-analytics-repository/types';

// ─── Storefront service factories & ports ─────────────────────────────────────
export {
  createAdminSearchAnalyticsService,
  createBrandService,
  createCategoryService,
  createCollectionService,
  createProductService,
  createTagService,
  createVariantService,
} from './features/catalog-factory';

// ─── Arabic/English Search Port & Refresh Helpers (#709) ──────────────────────
export {
  buildProductSearchFields,
  createPostgresSearchPort,
  escapeLikePattern,
  logCatalogSearch,
  rebuildSearchIndex,
  refreshSearchForBrand,
  refreshSearchForCategory,
  refreshSearchForProduct,
  searchCatalogProducts,
  suggestCatalogTerms,
  type CatalogSearchLogInput,
  type PostgresSearchPortOptions,
  type ProductSearchFields,
  type ProductSearchFieldsInput,
  type SearchCategorySuggestion,
  type SearchHit,
  type SearchMatchRank,
  type SearchPort,
  type SearchProductSuggestion,
  type SearchQueryInput,
  type SearchQueryResult,
  type SearchRefreshSummary,
  type SearchSort,
  type SearchSuggestInput,
  type SearchSuggestions,
} from './features/search';

// ─── Batch-by-ID & school-list public Catalog reads ───────────────────────────
export {
  findVariantCandidatesForCategory,
  getProductsByIds,
  getVariantDisplayDetails,
  getVariantsByIds,
  listAttributeValuesForCategory,
  lockVariantsForShare,
  stockUnits,
  type AttributeValues,
  type LockedVariantShareRow,
  type ProductRow,
  type StockTotalsByVariantIdsPort,
  type StockUnitMapping,
  type VariantCandidateFilter,
  type VariantCandidateRow,
  type VariantDisplayDetail,
  type VariantRow,
} from './features/catalog-queries';
export type {
  BeforeDeleteVariants,
  CatalogDatabase,
  CatalogExecutor,
  CatalogTransaction,
} from './helpers/database';

// ─── Administration services & types ──────────────────────────────────────────
export { AdminBrandService } from './features/administration-admin-brand-service';
export { AdminCategoryService } from './features/administration-admin-category-service';
export { AdminCollectionService } from './features/administration-admin-collection-service';
export { AdminProductMutationService } from './features/administration-admin-product-mutation-service';
export { AdminProductReadService } from './features/administration-admin-product-read-service';
export { AdminProductService } from './features/administration-admin-product-service';
export { AdminProductVariantService } from './features/administration-admin-product-variant-service';
export {
  buildGeneratedProductVariants,
  buildVariantKeyUpdates,
  mapAdminProductEditData,
  mapAdminProductListResult,
  type GeneratedProductVariantPayload,
  type VariantKeyUpdatePayload,
} from './features/administration-admin-product.helpers';
export {
  assertCatalogueWriteRules,
  ensureBrandExists,
  ensureCategoryExists,
  getExistingProductOrThrow,
  rethrowCatalogueWriteError,
  type CatalogueWriteRow,
} from './features/administration-admin-product.validation';
export { AdminTagService } from './features/administration-admin-tag-service';
export { ProductImportService } from './features/administration-product-import-service';
export type { AuditLogEntry } from './features/administration-audit-log-entry/types';
export type { IAdminBrandService } from './features/administration-i-admin-brand-service/types';
export type { IAdminCategoryService } from './features/administration-i-admin-category-service/types';
export type { IAdminCollectionService } from './features/administration-i-admin-collection-service/types';
export type {
  IAdminProductService,
  ProductEditData,
  ProductListFilters,
  ProductListItem,
  ProductListResult,
} from './features/administration-i-admin-product-service/types';
export type { IAdminTagService } from './features/administration-i-admin-tag-service/types';
export type {
  AuditLogCreateInput,
  AuditLogFilters,
  IAuditLogRepository,
} from './features/administration-i-audit-log-repository/types';
export type { IAuditLogService } from './features/administration-i-audit-log-service/types';
export type {
  ImportResult,
  ImportRowPreview,
  IProductImportService,
} from './features/administration-i-product-import-service/types';

// ─── Admin metrics ────────────────────────────────────────────────────────────
export { AdminCatalogMetrics } from './features/admin-metrics';
export { QueryError } from './features/admin-metrics/helpers';
