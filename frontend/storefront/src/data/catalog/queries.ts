import 'server-only';
import { DEFAULT_CURRENCY } from '@findeg/domain';
/**
 * Catalog Data Layer (Storefront)
 *
 * Provides slim, non-leaking DTOs and explicit per-function Next.js 16 caching:
 * - Cached catalogue reads use `cacheLife('catalog')` and tags:
 *   `catalog:products`, `catalog:product:<id>`, `catalog:taxonomy`.
 * - Search reads and `logCatalogSearch` stay uncached.
 * - PDP stock reads stay live (uncached); listing stock batches cache for <= 60s.
 */

import { cacheLife, cacheTag } from 'next/cache';
import {
  createBrandService,
  createCategoryService,
  createCollectionService,
  createProductService,
  createPostgresSearchPort,
  getFilterableAttributesForCategory,
  listActiveVariantPackRefs,
  logCatalogSearch,
  parse,
  resolveInStockVariantIdsForMap,
  type CategoryFilterableAttribute,
  type SearchSort,
} from '@findeg/catalog';
import { mapBrandOptions, mapCategoryOptions } from '../helpers/mappers';
import {
  loadAvailableBaseByVariantId,
  mapProductsWithInventory,
  mapProductsWithLiveInventory,
} from './inventory';
import { parseShopPlpQuery } from './plp-query';
import type {
  Category,
  CollectionPageViewModel,
  CollectionsPageData,
  FilterableAttribute,
  HomePageData,
  ProductDetailPageData,
  ProductPdpViewModel,
  SearchPageViewModel,
  ShopPageData,
  ShopPlpViewModel,
  Variant,
} from './types';

const FORBIDDEN_DTO_KEYS = new Set([
  'costPrice',
  'cost_price',
  'inventory',
  'warehouses',
  'warehouseBalances',
  'warehouse_balances',
  'firstActivatedAt',
  'first_activated_at',
]);

function mapFilterableAttributes(
  attrs: readonly CategoryFilterableAttribute[],
  locale: 'en' | 'ar',
): FilterableAttribute[] {
  return attrs.map((attr) => ({
    key: attr.key,
    dataType: attr.dataType,
    unit: attr.unit,
    label: attr.localizedLabel[locale] || attr.localizedLabel.en || attr.key,
    options: attr.options.map((opt) => ({
      key: opt.key,
      label: opt.localizedLabel[locale] || opt.localizedLabel.en || opt.key,
    })),
  }));
}

function mapToSortedRecord(map: ReadonlyMap<number, number>): Record<string, number> {
  const entries = [...map.entries()].sort(([a], [b]) => a - b);
  const record: Record<string, number> = {};
  for (const [id, qty] of entries) {
    record[String(id)] = qty;
  }
  return record;
}

/**
 * Recursively removes forbidden internal/staff keys from storefront DTOs.
 */
export function stripSensitiveCatalogFields<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripSensitiveCatalogFields(item)) as unknown as T;
  }
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_DTO_KEYS.has(key)) continue;
    result[key] = stripSensitiveCatalogFields(entry);
  }
  return result as T;
}

async function getCachedTaxonomy(resolvedLocale: ReturnType<typeof parse>) {
  'use cache';
  cacheTag('catalog:taxonomy');
  cacheLife('catalog');

  const categoryService = createCategoryService();
  const brandService = createBrandService();
  const [tree, brands] = await Promise.all([
    categoryService.getTree(resolvedLocale),
    brandService.getAll(true, resolvedLocale),
  ]);
  return stripSensitiveCatalogFields({ tree, brands });
}

async function getCachedShopPlpCatalogSlice(
  locale: string,
  slug: string[],
  queryKey: string,
  listing: ReturnType<typeof parseShopPlpQuery>,
  inStockOnly: boolean,
  availableBaseRecord: Record<string, number> | undefined,
) {
  'use cache';
  cacheTag('catalog:products', 'catalog:taxonomy');
  cacheLife('catalog');

  const resolvedLocale = parse(locale);
  const productService = createProductService();
  const categoryService = createCategoryService();

  let category = null;
  let currentCategoryName = '';
  if (slug.length > 0) {
    const categorySlug = slug[slug.length - 1];
    category = await categoryService.getBySlug(categorySlug, resolvedLocale);
    if (!category) return null;
    currentCategoryName = category.name;
  }

  const offset = (listing.page - 1) * listing.perPage;
  const [result, priceBounds, taxonomy, rawFilterableAttrs] = await Promise.all([
    productService.getFilteredProducts(
      {
        limit: listing.perPage,
        offset,
        isActive: true,
        categoryId: category?.id,
        brandIds: listing.brandIds,
        minPrice: listing.minPrice,
        maxPrice: listing.maxPrice,
        inStockOnly,
        availableBaseByVariantId: availableBaseRecord,
        attributeFilters: listing.attributeFilters,
        sort: listing.backendSort,
      },
      resolvedLocale,
    ),
    productService.getPriceBounds(category?.id),
    getCachedTaxonomy(resolvedLocale),
    category ? getFilterableAttributesForCategory(category.id) : Promise.resolve([]),
  ]);

  const mappedProducts = await mapProductsWithInventory(result.products, resolvedLocale);

  return stripSensitiveCatalogFields<ShopPlpViewModel>({
    products: mappedProducts,
    category,
    currentCategoryName,
    categoryOptions: mapCategoryOptions(taxonomy.tree, {}, resolvedLocale),
    brandOptions: mapBrandOptions(taxonomy.brands, {}),
    filterableAttributes: mapFilterableAttributes(rawFilterableAttrs, resolvedLocale),
    minPriceBound: priceBounds.minPrice,
    maxPriceBound: priceBounds.maxPrice,
    facetCounts: {
      categories: {},
      brands: {},
    },
    total: result.total,
    totalPages: Math.ceil(result.total / listing.perPage),
    page: listing.page,
    perPage: listing.perPage,
    from: mappedProducts.length > 0 ? offset + 1 : 0,
    to: mappedProducts.length > 0 ? offset + mappedProducts.length : 0,
    locale: resolvedLocale,
    query: queryKey,
    categorySlugPath: slug,
    filters: {
      minPrice: listing.minPrice ?? priceBounds.minPrice,
      maxPrice: listing.maxPrice ?? priceBounds.maxPrice,
      brandIds: listing.brandIds,
      inStockOnly,
      attributes: listing.attributes,
    },
    sort: listing.sort,
  });
}

/**
 * Shop PLP Data
 */
export async function getShopPlpViewModel(
  locale: string,
  slug: string[],
  query: Record<string, string | string[] | undefined>,
): Promise<ShopPlpViewModel | null> {
  const listing = parseShopPlpQuery(query);
  const inStockOnly = query.inStock === 'true';
  // Fetch availability outside `cacheLife('catalog')` so stock stays <= 60s fresh.
  const availableBaseRecord = inStockOnly
    ? mapToSortedRecord(await loadAvailableBaseByVariantId())
    : undefined;
  return getCachedShopPlpCatalogSlice(
    locale,
    slug,
    String(query.q || '') || '',
    listing,
    inStockOnly,
    availableBaseRecord,
  );
}

/**
 * Search Page Data — intentionally uncached so results stay live and every search
 * calls `logCatalogSearch` outside `'use cache'`.
 */
export async function getSearchPageViewModel(
  locale: string,
  rawQuery: string,
  query: Record<string, string | string[] | undefined>,
): Promise<SearchPageViewModel> {
  const resolvedLocale = parse(locale);
  const productService = createProductService();
  const listing = parseShopPlpQuery(query, { defaultSort: 'relevance' });
  const offset = (listing.page - 1) * listing.perPage;
  const inStockOnly = query.inStock === 'true';
  const brandId = listing.brandIds.length > 0 ? listing.brandIds[0] : undefined;
  const searchSort: SearchSort = listing.searchSort;

  const availableBaseByVariantId = inStockOnly ? await loadAvailableBaseByVariantId() : undefined;
  const searchPort = createPostgresSearchPort({
    getInStockVariantIds: async () => {
      const baseMap = availableBaseByVariantId ?? (await loadAvailableBaseByVariantId());
      const refs = await listActiveVariantPackRefs();
      return resolveInStockVariantIdsForMap(refs, baseMap);
    },
  });

  let items: Awaited<ReturnType<typeof productService.getByIds>> = [];
  let total = 0;

  if (!rawQuery.trim()) {
    const filtered = await productService.getFilteredProducts(
      {
        limit: listing.perPage,
        offset,
        isActive: true,
        brandIds: listing.brandIds,
        minPrice: listing.minPrice,
        maxPrice: listing.maxPrice,
        inStockOnly,
        availableBaseByVariantId,
        sort: searchSort === 'relevance' ? undefined : searchSort,
      },
      resolvedLocale,
    );
    items = filtered.products;
    total = filtered.total;
  } else {
    const searchResult = await searchPort.search({
      query: rawQuery,
      locale: resolvedLocale,
      brandId,
      minPrice: listing.minPrice,
      maxPrice: listing.maxPrice,
      inStockOnly,
      sort: searchSort,
      limit: listing.perPage,
      offset,
    });
    const pagedIds = searchResult.hits.map((hit) => hit.productId);
    items = await productService.getByIds(pagedIds, resolvedLocale);
    total = searchResult.total - (pagedIds.length - items.length);

    await logCatalogSearch({
      query: rawQuery,
      locale: resolvedLocale,
      resultsCount: total,
    }).catch((error) => {
      console.error('[getSearchPageViewModel] Failed to log search:', error);
    });
  }

  const [mappedItems, priceBounds, taxonomy] = await Promise.all([
    mapProductsWithInventory(items, resolvedLocale),
    productService.getPriceBounds(),
    getCachedTaxonomy(resolvedLocale),
  ]);

  return stripSensitiveCatalogFields<SearchPageViewModel>({
    mode: mappedItems.length > 0 ? 'search' : 'fallback',
    query: rawQuery,
    products: mappedItems,
    categoryOptions: mapCategoryOptions(taxonomy.tree, {}, resolvedLocale),
    brandOptions: mapBrandOptions(taxonomy.brands, {}),
    minPriceBound: priceBounds.minPrice,
    maxPriceBound: priceBounds.maxPrice,
    facetCounts: {
      categories: {},
      brands: {},
    },
    total,
    totalPages: Math.ceil(total / listing.perPage),
    page: listing.page,
    perPage: listing.perPage,
    from: mappedItems.length > 0 ? offset + 1 : 0,
    to: mappedItems.length > 0 ? offset + mappedItems.length : 0,
    exactCount: true,
    locale: resolvedLocale,
    categorySlugPath: [],
    filters: {
      minPrice: listing.minPrice ?? priceBounds.minPrice,
      maxPrice: listing.maxPrice ?? priceBounds.maxPrice,
      brandIds: listing.brandIds,
      inStockOnly,
      attributes: listing.attributes,
    },
    sort: listing.sort,
  });
}

/**
 * Metadata query for PDP
 */
export async function getProductBySlugOrIdForMetadata(locale: string, slug: string) {
  'use cache';
  cacheTag('catalog:products');
  cacheLife('catalog');

  const resolvedLocale = parse(locale);
  const products = createProductService();

  const product = /^\d+$/.test(slug)
    ? await products.getById(Number(slug), resolvedLocale)
    : await products.getBySlug(slug, resolvedLocale);

  return product ? stripSensitiveCatalogFields(product) : null;
}

/**
 * Top product slugs for static params
 */
export async function getTopProductSlugsForStaticParams(limit: number = 100) {
  'use cache';
  cacheTag('catalog:products');
  cacheLife('catalog');

  const products = createProductService();
  const allProducts = await products.getAll('en');
  return allProducts.slice(0, limit).map((p) => p.slug || String(p.id));
}

async function getCachedPdpCatalogData(locale: string, slug: string) {
  'use cache';
  cacheTag('catalog:products', 'catalog:taxonomy');
  cacheLife('catalog');

  const resolvedLocale = parse(locale);
  const productService = createProductService();
  const brandService = createBrandService();
  const categoryService = createCategoryService();

  const product = await productService.getBySlug(slug, resolvedLocale);
  if (!product) return null;

  cacheTag(`catalog:product:${String(product.id)}`);

  const [brand, category, related] = await Promise.all([
    product.brandId ? brandService.getById(product.brandId, resolvedLocale) : Promise.resolve(null),
    product.categoryId
      ? categoryService.getById(product.categoryId, resolvedLocale)
      : Promise.resolve(null),
    productService.getRelatedProducts(product, 4, resolvedLocale),
  ]);

  const categories = category ? ([category] as Category[]) : [];
  const mappedRelated = await mapProductsWithInventory(related, resolvedLocale);

  return stripSensitiveCatalogFields({
    product,
    brand,
    categories,
    relatedProducts: mappedRelated,
  });
}

/**
 * Full PDP View Model query: catalogue data cached with `catalog` profile & tags,
 * while PDP stock is read live outside `'use cache'`.
 */
export async function getProductPdp(
  locale: string,
  slug: string,
): Promise<ProductPdpViewModel | null> {
  const resolvedLocale = parse(locale);
  const cached = await getCachedPdpCatalogData(resolvedLocale, slug);
  if (!cached) return null;

  const [liveProduct] = await mapProductsWithLiveInventory([cached.product], resolvedLocale);
  if (!liveProduct) return null;

  const totalAvailable = (liveProduct.variants || []).reduce(
    (sum, variant) => sum + Math.max(0, variant.availableUnits ?? 0),
    0,
  );

  return stripSensitiveCatalogFields<ProductPdpViewModel>({
    product: liveProduct,
    selectedVariant:
      ((liveProduct.variants?.find((v) => v.isDefault) || liveProduct.variants?.[0]) as Variant) ||
      null,
    canonicalSlug: slug,
    brand: cached.brand,
    categories: cached.categories,
    relatedProducts: cached.relatedProducts,
    shouldRedirect: false,
    canonicalPath: `/shop/products/${slug}`,
    stockSnapshot: {
      inStock: totalAvailable > 0,
      quantity: totalAvailable,
    },
    breadcrumbs: [
      { label: 'Home', href: '/' },
      { label: 'Shop', href: '/shop' },
      ...(cached.categories[0]
        ? [
            {
              label: cached.categories[0].name,
              href: `/shop?categoryId=${cached.categories[0].id}`,
            },
          ]
        : []),
      { label: liveProduct.name },
    ],
  });
}

async function getCachedProductDetailCatalogData(productId: number, language: string) {
  'use cache';
  const locale = parse(language);
  cacheTag('catalog:products', `catalog:product:${String(productId)}`);
  cacheLife('catalog');

  const productService = createProductService();
  const product = await productService.getById(productId, locale);
  if (!product) return null;

  const related = await productService.getRelatedProducts(product, 4, locale);
  const mappedRelated = await mapProductsWithInventory(related, locale);

  return stripSensitiveCatalogFields({
    product,
    relatedProducts: mappedRelated,
  });
}

/**
 * Product detail page data (legacy helper) — catalogue data cached, PDP stock live.
 */
export async function getProductDetailPageData(
  productId: number,
  language: string,
): Promise<ProductDetailPageData | null> {
  const locale = parse(language);
  const cached = await getCachedProductDetailCatalogData(productId, locale);
  if (!cached) return null;

  const [liveProduct] = await mapProductsWithLiveInventory([cached.product], locale);
  if (!liveProduct) return null;

  return stripSensitiveCatalogFields<ProductDetailPageData>({
    product: liveProduct,
    relatedProducts: cached.relatedProducts,
  });
}

/**
 * Product IDs for Static Params
 */
export async function getProductIdsForStaticParams(): Promise<number[]> {
  'use cache';
  cacheTag('catalog:products');
  cacheLife('catalog');

  const products = createProductService();
  const all = await products.getAll('en');
  return all.map((p) => p.id);
}

/**
 * Home page data
 */
export async function getHomePageData(language: string): Promise<HomePageData> {
  'use cache';
  const locale = parse(language);
  cacheTag('catalog:products', 'catalog:taxonomy');
  cacheLife('catalog');

  const productService = createProductService();
  const categoryService = createCategoryService();
  const collectionService = createCollectionService();

  const [products, categories, collections] = await Promise.all([
    productService.getAll(locale),
    categoryService.getAll(locale),
    collectionService.getAllCollections(),
  ]);

  const mappedProducts = await mapProductsWithInventory(products, locale);

  return stripSensitiveCatalogFields<HomePageData>({
    featuredProducts: mappedProducts.slice(0, 8),
    heroProducts: mappedProducts.slice(0, 3),
    categories: categories.filter((c) => c.parentId === null) as Category[],
    collections,
  });
}

/**
 * Shop listing page data
 */
export async function getShopPageData(language: string): Promise<ShopPageData> {
  'use cache';
  const locale = parse(language);
  cacheTag('catalog:products', 'catalog:taxonomy');
  cacheLife('catalog');

  const productService = createProductService();
  const categoryService = createCategoryService();
  const [products, categories] = await Promise.all([
    productService.getAll(locale),
    categoryService.getAll(locale),
  ]);

  const mappedProducts = await mapProductsWithInventory(products, locale);

  return stripSensitiveCatalogFields<ShopPageData>({
    products: mappedProducts,
    categories: categories as Category[],
    total: products.length,
  });
}

/**
 * Collections listing page data
 */
export async function getCollectionsPage(language: string): Promise<CollectionsPageData> {
  'use cache';
  const locale = parse(language);
  cacheTag('catalog:taxonomy');
  cacheLife('catalog');

  const collectionService = createCollectionService();
  const categoryService = createCategoryService();
  const [collections, categories] = await Promise.all([
    collectionService.getAllCollections(),
    categoryService.getAll(locale),
  ]);

  return stripSensitiveCatalogFields<CollectionsPageData>({
    collections,
    trendingCategories: categories.slice(0, 6) as Category[],
  });
}

/**
 * Collection Page Data
 */
export async function getCollectionPageViewModel(
  slug: string,
  locale: string,
  _query: Record<string, string | string[] | undefined>,
): Promise<CollectionPageViewModel | null> {
  'use cache';
  const resolvedLocale = parse(locale);
  cacheTag('catalog:products', 'catalog:taxonomy');
  cacheLife('catalog');

  const collectionService = createCollectionService();
  const productService = createProductService();
  const collection = await collectionService.getCollectionBySlug(slug);
  if (!collection) return null;

  const tagIds =
    (collection as unknown as { tags?: { id: number }[] }).tags?.map((t) => t.id) || [];
  const [products, priceBounds, taxonomy] = await Promise.all([
    tagIds.length > 0
      ? productService.getProductsByTagIds(tagIds, resolvedLocale)
      : Promise.resolve([]),
    productService.getPriceBounds(),
    getCachedTaxonomy(resolvedLocale),
  ]);
  const mappedProducts = await mapProductsWithInventory(products, resolvedLocale);

  return stripSensitiveCatalogFields<CollectionPageViewModel>({
    collection,
    products: mappedProducts,
    categoryOptions: mapCategoryOptions(taxonomy.tree, {}, resolvedLocale),
    brandOptions: mapBrandOptions(taxonomy.brands, {}),
    minPriceBound: priceBounds.minPrice,
    maxPriceBound: priceBounds.maxPrice,
    facetCounts: {
      categories: {},
      brands: {},
    },
    total: products.length,
    totalPages: 1,
    page: 1,
    perPage: mappedProducts.length,
    from: mappedProducts.length > 0 ? 1 : 0,
    to: mappedProducts.length,
    locale: resolvedLocale,
    categorySlugPath: [],
    filters: {
      minPrice: priceBounds.minPrice,
      maxPrice: priceBounds.maxPrice,
      brandIds: [],
      inStockOnly: false,
    },
    sort: 'newest',
  });
}

/**
 * Get hierarchical category tree for navigation
 */
export async function getCategoryTree(locale: string = 'en') {
  'use cache';
  const resolvedLocale = parse(locale);
  cacheTag('catalog:taxonomy');
  cacheLife('catalog');

  const categories = createCategoryService();
  const tree = await categories.getTree(resolvedLocale);

  return tree.map((c) => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    parentId: c.parentId || undefined,
    icon: c.icon,
    image: c.image,
  }));
}

/**
 * Get real-time pricing for a specific product variant (cached with `catalog` profile).
 */
export async function getProductPricing(payload: { productId: number; variantId: number }) {
  'use cache';
  cacheTag('catalog:products', `catalog:product:${String(payload.productId)}`);
  cacheLife('catalog');

  const products = createProductService();
  const product = await products.getById(payload.productId);

  if (!product) return { success: false, error: 'Product not found' };

  const variant = product.variants?.find((v) => v.id === payload.variantId);
  if (!variant) return { success: false, error: 'Variant not found' };

  return {
    success: true,
    data: {
      unitPrice: variant.basePrice,
      currency: DEFAULT_CURRENCY,
    },
  };
}
