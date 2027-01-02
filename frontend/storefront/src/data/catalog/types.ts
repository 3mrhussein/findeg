import type {
  Product as BaseProduct,
  Variant as BaseVariant,
  Brand as BaseBrand,
  Category as BaseCategory,
  Collection as BaseCollection,
} from '@findeg/catalog';

export interface Product extends Omit<BaseProduct, 'variants'> {
  slug: string;
  brandName?: string;
  categoryName?: string;
  variants?: Variant[];
  isNew?: boolean;
}

/**
 * Slim storefront variant DTO: omits `costPrice` and per-warehouse `inventory` balances.
 */
export interface Variant extends Omit<BaseVariant, 'costPrice' | 'inventory'> {
  availableUnits?: number;
  inStock?: boolean;
}

export type Brand = BaseBrand;
export type Category = BaseCategory;
export type Collection = BaseCollection;

/**
 * Filter Types
 */
export interface FilterOption {
  id: string;
  label: string;
  count?: number;
  isSelected?: boolean;
}

export interface FilterableAttributeOption {
  key: string;
  label: string;
}

export interface FilterableAttribute {
  key: string;
  dataType: string;
  unit: string | null;
  label: string;
  options: FilterableAttributeOption[];
}

export interface ShopPlpFilters {
  query?: string;
  minPrice: number;
  maxPrice: number;
  brandIds: number[];
  inStockOnly: boolean;
  attributes?: Record<string, string[]>;
  sortBy?: string;
  page?: number;
  limit?: number;
}

export interface ShopPlpFacetCounts {
  categories: Record<string, number>;
  brands: Record<string, number>;
}

export interface CategoryFilterOption extends FilterOption {
  parentId: string | number | null;
  slug: string;
  children?: CategoryFilterOption[];
}

/**
 * Shared Listing View Model Base
 */
export type ShopPlpSort = 'newest' | 'price-low-high' | 'price-high-low' | 'relevance';

export interface BaseListingViewModel {
  products: Product[];
  filteredProducts?: Product[];
  categoryOptions: CategoryFilterOption[];
  brandOptions: FilterOption[];
  filterableAttributes?: FilterableAttribute[];
  minPriceBound: number;
  maxPriceBound: number;
  facetCounts: ShopPlpFacetCounts;
  total: number;
  totalPages: number;
  page: number;
  perPage: number;
  from: number;
  to: number;
  locale: string;
}

/**
 * Product Listing Page (PLP) View Model
 */
export interface ShopPlpViewModel extends BaseListingViewModel {
  query: string;
  category?: Category | null;
  currentCategoryName?: string;
  categorySlugPath: string[];
  filters: ShopPlpFilters;
  sort: ShopPlpSort;
}

/**
 * Search Page View Model
 */
export interface SearchPageViewModel extends ShopPlpViewModel {
  mode: 'search' | 'fallback';
  query: string;
  exactCount: boolean;
}

/**
 * Collection Page View Model
 */
export interface CollectionPageViewModel extends BaseListingViewModel {
  collection: Collection;
  categorySlugPath: string[];
  filters: ShopPlpFilters;
  sort: ShopPlpSort;
}

/**
 * Product Detail Page (PDP) View Model
 */
export interface ProductPdpViewModel {
  product: Product;
  selectedVariant: Variant | null;
  canonicalSlug: string;
  brand: Brand | null;
  categories: Category[];
  relatedProducts: Product[];
  shouldRedirect: boolean;
  canonicalPath: string;
  stockSnapshot: {
    inStock: boolean;
    quantity: number;
  };
  breadcrumbs: { label: string; href?: string }[];
}

/**
 * Home Page Data
 */
export interface HomePageData {
  featuredProducts: Product[];
  heroProducts: Product[];
  categories: Category[];
  collections: Collection[];
}

/**
 * Shop Listing Page Data (Simplified)
 */
export interface ShopPageData {
  products: Product[];
  categories: Category[];
  total: number;
}

/**
 * Product Detail Page Data (Simplified)
 */
export interface ProductDetailPageData {
  product: Product;
  relatedProducts: Product[];
}

/**
 * Collections Page Data
 */
export interface CollectionsPageData {
  collections: Collection[];
  trendingCategories: Category[];
}
