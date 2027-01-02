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
  getFilterableAttributesForCategory,
  getFilteredProducts,
  isVariantInStockForBase,
  listActiveVariantPackRefs,
  resolveInStockProductIdsForMap,
  resolveInStockVariantIdsForMap,
  getVariantDisplayDetails,
  getVariantsByIds,
  listAttributeValuesForCategory,
  lockVariantsForShare,
  stockUnits,
  type AttributeValues,
  type AvailableBaseUnitsMap,
  type CategoryFilterableAttribute,
  type CategoryFilterableAttributeOption,
  type LockedVariantShareRow,
  type ProductRow,
  type StockTotalsByVariantIdsPort,
  type StockUnitMapping,
  type VariantCandidateFilter,
  type VariantCandidateRow,
  type VariantDisplayDetail,
  type VariantPackRef,
  type VariantRow,
} from './features/catalog-queries';
export type {
  BeforeDeleteVariants,
  CatalogDatabase,
  CatalogExecutor,
  CatalogTransaction,
} from './helpers/database';

// ─── Catalog events (`catalog.changed` v1) ───────────────────────────────────
export {
  CATALOG_CHANGED_KIND,
  catalogChangedId,
  enqueueCatalogChanged,
  recordCatalogMutation,
  type CatalogActor,
  type CatalogChangedPayload,
  type CatalogChangedScope,
  type EnqueueCatalogChangedInput,
  type RecordCatalogMutationInput,
} from './features/events';

// ─── Plain Catalog commands (`Result`-returning, transactional) ───────────────
export {
  bulkActivateProducts,
  bulkDeactivateProducts,
  bulkDeleteProducts,
  bulkDeleteTags,
  bulkUpdateTagStatus,
  CATALOG_ERROR_CODES,
  createBrand,
  createCategory,
  createCollection,
  createProduct,
  createTag,
  deactivateVariant,
  deleteBrand,
  deleteCategory,
  deleteCollection,
  deleteProduct,
  deleteTag,
  duplicateProduct,
  generateVariants,
  moveCategoryDown,
  moveCategoryUp,
  rebuildVariantKeys,
  reorderCategories,
  reorderCollections,
  setProductStatus,
  toggleBrandStatus,
  toggleTagStatus,
  updateBrand,
  updateCategory,
  updateCollection,
  updateProduct,
  updateTag,
  upsertVariantImages,
  type BrandCommandInput,
  type CatalogCommandOptions,
  type CatalogErrorCode,
  type CategoryCommandInput,
  type CollectionCommandInput,
  type CreateProductCommandInput,
  type CreateVariantCommandInput,
  type GenerateVariantsCommandInput,
  type ProductCommandOptions,
  type ProductEditData,
  type ProductListFilters,
  type ProductListItem,
  type ProductListResult,
  type ProductVariantEditRow,
  type TagCommandInput,
  type UpdateProductCommandInput,
  type UpdateVariantCommandInput,
  type UpsertVariantImagesCommandInput,
} from './features/commands';

// ─── Plain Admin Catalog queries (uncached reads, zero raw throws) ────────────
export {
  checkBrandSlugAvailable,
  checkCategorySlugAvailable,
  checkCollectionSlugAvailable,
  checkProductSkuAvailable,
  checkProductSlugAvailable,
  checkTagSlugAvailable,
  getAdminBrandById,
  getAdminBrands,
  getAdminCatalogCounts,
  getAdminCategories,
  getAdminCategoryById,
  getAdminCategoryTree,
  getAdminCollectionById,
  getAdminCollections,
  getAdminProductForEdit,
  getAdminProductsList,
  getAdminTagById,
  getAdminTags,
  getAdminTagsGrouped,
  getBrandProductCount,
  getCatalogHealthStats,
  getCategoryProductCount,
  getCategoryProductDistribution,
  getTagProductCount,
  listDistinctTagGroups,
  type AdminCatalogCounts,
  type AdminCategoryRow,
  type AdminCategoryTreeNode,
  type AdminCollectionRow,
  type AdminCollectionWithTags,
  type AdminTagRow,
} from './features/admin-queries';
