import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  inArray,
  like,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { normalizeSearchText, tokenizeSearchQuery } from '@findeg/domain';
import { categories, products, productVariants, variantImages } from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../helpers/database';
import { asTranslationMap, pick } from '../catalog-locale';
import {
  DEFAULT_SEARCH_LIMIT,
  SEARCH_NAME_SEPARATOR,
  SEARCH_RANK,
  SUGGEST_CATEGORY_LIMIT,
  SUGGEST_PRODUCT_LIMIT,
} from './constants';
import {
  buildProductSearchFields,
  escapeLikePattern,
  getLanguageBreakdown,
  getLowCTRSearches,
  getMetrics,
  getTopSearches,
  getZeroResultSearches,
  logCatalogSearch,
  rebuildSearchIndex,
  refreshSearchForBrand,
  refreshSearchForCategory,
  refreshSearchForProduct,
  searchLogs,
} from './helpers';
import type {
  CatalogSearchLogInput,
  LanguageBreakdown,
  LowCTRSearch,
  PostgresSearchPortOptions,
  ProductSearchFields,
  ProductSearchFieldsInput,
  SearchAnalyticsMetrics,
  SearchCategorySuggestion,
  SearchHit,
  SearchMatchRank,
  SearchPort,
  SearchProductSuggestion,
  SearchQueryInput,
  SearchQueryResult,
  SearchRefreshSummary,
  SearchSort,
  SearchSuggestInput,
  SearchSuggestions,
  TopSearchQuery,
  ZeroResultSearch,
} from './types';

function toMatchRank(value: number): SearchMatchRank {
  if (value <= SEARCH_RANK.EXACT_SKU) return SEARCH_RANK.EXACT_SKU;
  if (value === SEARCH_RANK.EXACT_NAME) return SEARCH_RANK.EXACT_NAME;
  if (value === SEARCH_RANK.ALL_TOKENS_IN_NAME) return SEARCH_RANK.ALL_TOKENS_IN_NAME;
  return SEARCH_RANK.ALL_TOKENS_IN_TEXT;
}

function buildDelimitedSearchName(): SQL<string> {
  return sql<string>`${SEARCH_NAME_SEPARATOR}::text || ${products.searchName} || ${SEARCH_NAME_SEPARATOR}::text`;
}

function buildAllTokensLike(
  column: typeof products.searchName | typeof products.searchText,
  tokens: readonly string[],
): SQL {
  const predicates = tokens.map((token) => like(column, `%${escapeLikePattern(token)}%`));
  return and(...predicates) as SQL;
}

/**
 * Executes token-AND catalog search over normalized `catalog.products` search columns
 * with strict deterministic ranking:
 * 1. Exact SKU match (case-insensitive normalized)
 * 2. Exact normalized name match (`search_name = normalizedQuery` or exact bilingual segment)
 * 3. All tokens present in `search_name`
 * 4. All tokens present in `search_text`
 * 5. Product `id` ascending tie-breaker
 */
export async function searchCatalogProducts(
  input: SearchQueryInput,
  options?: PostgresSearchPortOptions,
): Promise<SearchQueryResult> {
  const normalizedQuery = normalizeSearchText(input.query);
  const tokens = tokenizeSearchQuery(input.query);
  if (tokens.length === 0) {
    return { hits: [], total: 0 };
  }

  let resolvedInStockIds: readonly number[] | undefined;
  if (input.inStockOnly) {
    resolvedInStockIds =
      input.inStockVariantIds !== undefined
        ? input.inStockVariantIds
        : options?.getInStockVariantIds
          ? await options.getInStockVariantIds()
          : [];
    if (resolvedInStockIds.length === 0) {
      return { hits: [], total: 0 };
    }
  }

  const exec = await resolveCatalogExecutor(options?.executor);
  const conditions: SQL[] = [eq(products.isActive, true)];

  if (input.categoryId !== undefined) {
    const catRows = await exec
      .select({ path: categories.path })
      .from(categories)
      .where(eq(categories.id, input.categoryId))
      .limit(1);
    const cat = catRows.at(0);
    if (!cat) return { hits: [], total: 0 };
    conditions.push(like(categories.path, `${escapeLikePattern(cat.path)}%`));
  }

  if (input.brandId !== undefined) {
    conditions.push(eq(products.brandId, input.brandId));
  }

  const exactSkuVariants = alias(productVariants, 'pv_exact_sku');
  const exactSkuExpr = exists(
    exec
      .select({ one: sql<number>`1` })
      .from(exactSkuVariants)
      .where(
        and(
          eq(exactSkuVariants.productId, products.id),
          eq(exactSkuVariants.isActive, true),
          eq(sql`lower(${exactSkuVariants.sku})`, normalizedQuery),
        ),
      ),
  );

  const allTokensInTextExpr = buildAllTokensLike(products.searchText, tokens);
  const allTokensInNameExpr = buildAllTokensLike(products.searchName, tokens);
  conditions.push(or(exactSkuExpr, allTokensInTextExpr) as SQL);

  if (input.minPrice !== undefined) {
    const minPriceVariants = alias(productVariants, 'pv_min_price');
    conditions.push(
      exists(
        exec
          .select({ one: sql<number>`1` })
          .from(minPriceVariants)
          .where(
            and(
              eq(minPriceVariants.productId, products.id),
              eq(minPriceVariants.isActive, true),
              gte(minPriceVariants.basePrice, String(input.minPrice)),
            ),
          ),
      ),
    );
  }

  if (input.maxPrice !== undefined) {
    const maxPriceVariants = alias(productVariants, 'pv_max_price');
    conditions.push(
      exists(
        exec
          .select({ one: sql<number>`1` })
          .from(maxPriceVariants)
          .where(
            and(
              eq(maxPriceVariants.productId, products.id),
              eq(maxPriceVariants.isActive, true),
              lte(maxPriceVariants.basePrice, String(input.maxPrice)),
            ),
          ),
      ),
    );
  }

  if (input.inStockOnly && resolvedInStockIds) {
    const inStockVariants = alias(productVariants, 'pv_in_stock');
    conditions.push(
      exists(
        exec
          .select({ one: sql<number>`1` })
          .from(inStockVariants)
          .where(
            and(
              eq(inStockVariants.productId, products.id),
              eq(inStockVariants.isActive, true),
              inArray(inStockVariants.id, [...resolvedInStockIds]),
            ),
          ),
      ),
    );
  }

  const escapedQuery = escapeLikePattern(normalizedQuery);
  const exactSegmentPattern = `%${SEARCH_NAME_SEPARATOR}${escapedQuery}${SEARCH_NAME_SEPARATOR}%`;
  const exactNameExpr = or(
    eq(products.searchName, normalizedQuery),
    like(buildDelimitedSearchName(), exactSegmentPattern),
  ) as SQL;

  const rankExpr = sql<number>`case
    when ${exactSkuExpr} then ${SEARCH_RANK.EXACT_SKU}
    when ${exactNameExpr} then ${SEARCH_RANK.EXACT_NAME}
    when ${allTokensInNameExpr} then ${SEARCH_RANK.ALL_TOKENS_IN_NAME}
    else ${SEARCH_RANK.ALL_TOKENS_IN_TEXT}
  end`.mapWith(Number);

  const whereClause = and(...conditions);
  const totalRows = await exec
    .select({ total: sql<number>`count(distinct ${products.id})`.mapWith(Number) })
    .from(products)
    .innerJoin(
      productVariants,
      and(eq(productVariants.productId, products.id), eq(productVariants.isActive, true)),
    )
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(whereClause);

  const total = totalRows.at(0)?.total ?? 0;
  const limit = input.limit ?? DEFAULT_SEARCH_LIMIT;
  const offset = input.offset ?? 0;
  if (total === 0 || limit <= 0) {
    return { hits: [], total };
  }

  const sort: SearchSort = input.sort ?? 'relevance';
  const orderBy =
    sort === 'price_asc'
      ? [asc(sql`min(${productVariants.basePrice})`), asc(products.id)]
      : sort === 'price_desc'
        ? [desc(sql`min(${productVariants.basePrice})`), asc(products.id)]
        : sort === 'newest'
          ? [desc(products.createdAt), asc(products.id)]
          : [asc(rankExpr), asc(products.id)];

  const rows = await exec
    .select({
      productId: products.id,
      rank: rankExpr,
    })
    .from(products)
    .innerJoin(
      productVariants,
      and(eq(productVariants.productId, products.id), eq(productVariants.isActive, true)),
    )
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(whereClause)
    .groupBy(products.id)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  const hits: SearchHit[] = rows.map((row) => ({
    productId: row.productId,
    rank: toMatchRank(row.rank),
  }));

  return { hits, total };
}

/**
 * Returns product and category suggestions driven by normalized `search_name` / `search_text`
 * columns (and the same `@findeg/domain` normalizer for category names, since categories have
 * no dedicated search columns).
 */
export async function suggestCatalogTerms(
  input: SearchSuggestInput,
  executor?: CatalogExecutor,
): Promise<SearchSuggestions> {
  const normalizedQuery = normalizeSearchText(input.query);
  const tokens = tokenizeSearchQuery(input.query);
  if (tokens.length === 0) {
    return { products: [], categories: [] };
  }

  const exec = await resolveCatalogExecutor(executor);
  const productLimit = input.productLimit ?? SUGGEST_PRODUCT_LIMIT;
  const categoryLimit = input.categoryLimit ?? SUGGEST_CATEGORY_LIMIT;

  const escapedQuery = escapeLikePattern(normalizedQuery);
  const prefixPattern = `${escapedQuery}%`;
  const segmentPrefixPattern = `%${SEARCH_NAME_SEPARATOR}${escapedQuery}%`;
  const allTokensInNameExpr = buildAllTokensLike(products.searchName, tokens);
  const allTokensInTextExpr = buildAllTokensLike(products.searchText, tokens);

  const suggestRankExpr = sql<number>`case
    when ${like(products.searchName, prefixPattern)} or ${like(buildDelimitedSearchName(), segmentPrefixPattern)} then 1
    when ${allTokensInNameExpr} then 2
    else 3
  end`;

  const [productRows, categoryRows] = await Promise.all([
    exec
      .select({
        id: products.id,
        slug: products.slug,
        localizedName: products.localizedName,
      })
      .from(products)
      .where(and(eq(products.isActive, true), allTokensInTextExpr))
      .orderBy(asc(suggestRankExpr), asc(products.id))
      .limit(productLimit),
    exec
      .select({
        id: categories.id,
        slug: categories.slug,
        localizedName: categories.localizedName,
        sortOrder: categories.sortOrder,
      })
      .from(categories)
      .where(eq(categories.isActive, true))
      .orderBy(asc(categories.sortOrder), asc(categories.id)),
  ]);

  const imageByProductId = new Map<number, string>();
  const productIds = productRows.map((row) => row.id);
  if (productIds.length > 0) {
    const defaultVariants = await exec
      .selectDistinctOn([productVariants.productId], {
        productId: productVariants.productId,
        variantId: productVariants.id,
      })
      .from(productVariants)
      .where(
        and(inArray(productVariants.productId, productIds), eq(productVariants.isActive, true)),
      )
      .orderBy(
        productVariants.productId,
        desc(productVariants.isDefault),
        asc(productVariants.sortOrder),
        asc(productVariants.id),
      );
    const variantIds = defaultVariants.map((row) => row.variantId);
    if (variantIds.length > 0) {
      const images = await exec
        .select({ variantId: variantImages.variantId, url: variantImages.url })
        .from(variantImages)
        .where(
          and(inArray(variantImages.variantId, variantIds), eq(variantImages.displayOrder, 0)),
        );
      const urlByVariant = new Map(images.map((img) => [img.variantId, img.url]));
      for (const variant of defaultVariants) {
        const url = urlByVariant.get(variant.variantId);
        if (url) imageByProductId.set(variant.productId, url);
      }
    }
  }

  const matchedCategories = categoryRows
    .map((row) => {
      const nameMap = asTranslationMap(row.localizedName);
      const normEn = normalizeSearchText(nameMap.en);
      const normAr = normalizeSearchText(nameMap.ar ?? '');
      const combined = `${normEn} ${normAr}`.trim();
      const matches = tokens.every((token) => combined.includes(token));
      if (!matches) return null;
      const isPrefix = normEn.startsWith(normalizedQuery) || normAr.startsWith(normalizedQuery);
      return {
        id: row.id,
        slug: row.slug,
        name: pick(nameMap, input.locale),
        sortOrder: row.sortOrder,
        isPrefix,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort((a, b) => {
      if (a.isPrefix !== b.isPrefix) return a.isPrefix ? -1 : 1;
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
      return a.id - b.id;
    })
    .slice(0, categoryLimit)
    .map(({ id, slug, name }) => ({ id, slug, name }));

  const suggestedProducts: SearchProductSuggestion[] = productRows.map((row) => ({
    id: row.id,
    name: pick(asTranslationMap(row.localizedName), input.locale),
    slug: row.slug,
    imageUrl: imageByProductId.get(row.id),
  }));

  return {
    products: suggestedProducts,
    categories: matchedCategories,
  };
}

/**
 * Default PostgreSQL implementation of `SearchPort` backed by normalized
 * `catalog.products.{search_name,search_text}` columns (no `pg_trgm`, no Arabic stemmer).
 */
export function createPostgresSearchPort(options?: PostgresSearchPortOptions): SearchPort {
  return {
    search: (input) => searchCatalogProducts(input, options),
    suggest: (input) => suggestCatalogTerms(input, options?.executor),
  };
}

export {
  buildProductSearchFields,
  escapeLikePattern,
  getLanguageBreakdown,
  getLowCTRSearches,
  getMetrics,
  getTopSearches,
  getZeroResultSearches,
  logCatalogSearch,
  rebuildSearchIndex,
  refreshSearchForBrand,
  refreshSearchForCategory,
  refreshSearchForProduct,
  searchLogs,
};
export type {
  CatalogSearchLogInput,
  LanguageBreakdown,
  LowCTRSearch,
  PostgresSearchPortOptions,
  ProductSearchFields,
  ProductSearchFieldsInput,
  SearchAnalyticsMetrics,
  SearchCategorySuggestion,
  SearchHit,
  SearchMatchRank,
  SearchPort,
  SearchProductSuggestion,
  SearchQueryInput,
  SearchQueryResult,
  SearchRefreshSummary,
  SearchSort,
  SearchSuggestInput,
  SearchSuggestions,
  TopSearchQuery,
  ZeroResultSearch,
};
