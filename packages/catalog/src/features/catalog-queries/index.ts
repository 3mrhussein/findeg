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
  getFilterableAttributesForCategory,
  getFiltered as getFilteredProducts,
  getVariantsByIds,
  isVariantInStockForBase,
  listActiveVariantPackRefs,
  resolveInStockProductIdsForMap,
  resolveInStockVariantIdsForMap,
  type AvailableBaseUnitsMap,
  type CategoryFilterableAttribute,
  type CategoryFilterableAttributeOption,
  type ProductFiltersInput,
  type ProductListingSort,
  type ProductRow,
  type VariantPackRef,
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
