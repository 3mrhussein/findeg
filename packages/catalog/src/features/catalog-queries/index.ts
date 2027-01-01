import * as brandQueries from './helpers/brands';
import * as categoryQueries from './helpers/categories';
import * as collectionQueries from './helpers/collections';
import * as productQueries from './helpers/products';
import * as tagQueries from './helpers/tags';

export { brandQueries, categoryQueries, collectionQueries, productQueries, tagQueries };

export {
  countProductsByBrandId,
  create as createBrand,
  deleteById as deleteBrand,
  getAll as getAllBrands,
  getById as getBrandById,
  getBySlug as getBrandBySlug,
  update as updateBrand,
} from './helpers/brands';

export { getBrandCountRaw, getCategoryCountRaw, getProductCountRaw } from './helpers/counts';
export {
  categoryDistributionRawSchema as CategoryDistributionRawSchema,
  getCategoryDistributionRaw,
  type CategoryDistributionRaw,
} from './helpers/distribution';
export {
  catalogHealthRawSchema as CatalogHealthRawSchema,
  getCatalogHealthRaw,
  type CatalogHealthRaw,
} from './helpers/health';

export {
  countProducts,
  getAll as getAllProducts,
  getById as getProductById,
  getByIds as getProductsByIds,
  getFiltered as getFilteredProducts,
  getVariantsByIds,
  type ProductFiltersInput,
  type ProductListingSort,
  type ProductRow,
  type VariantRow,
} from './helpers/products';

export {
  getAdminProductForEditRaw,
  getAdminProductsListRaw,
  type AdminProductListQueryFilters,
  type AdminProductListQueryResult,
  type AdminProductListRowRaw,
  type StockTotalsByVariantIdsPort,
} from './helpers/admin-product-reads';

export {
  executeCatalogScoredSearchRaw,
  getCatalogSuggestionsRaw,
  type CatalogSearchQueryRawParams,
  type CatalogSearchScoreRowRaw,
  type CatalogSearchSuggestionCategoryRaw,
  type CatalogSearchSuggestionProductRaw,
} from './helpers/search';

export {
  findVariantCandidatesForCategory,
  getVariantDisplayDetails,
  listAttributeValuesForCategory,
  lockVariantsForShare,
  stockUnits,
  type AttributeValues,
  type LockedVariantShareRow,
  type StockUnitMapping,
  type VariantCandidateFilter,
  type VariantCandidateRow,
  type VariantDisplayDetail,
} from './helpers/school-list-reads';
