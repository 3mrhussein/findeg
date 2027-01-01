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
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { categories, products, productVariants, variantImages } from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';

export interface CatalogSearchQueryRawParams {
  categoryId?: number;
  brandId?: number;
  minPrice?: number;
  maxPrice?: number;
  inStockOnly?: boolean;
  /** Pre-resolved in-stock variant IDs supplied by `@findeg/inventory` via app composition. */
  inStockVariantIds?: number[];
}

export interface CatalogSearchScoreRowRaw {
  productId: number;
  score: number;
}

export interface CatalogSearchSuggestionProductRaw {
  id: number;
  name: string;
  imageUrl?: string;
}

export interface CatalogSearchSuggestionCategoryRaw {
  id: number;
  slug: string;
  name: string;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function localizedText(column: SQLWrapper, locale: string): SQL {
  return sql`coalesce(nullif(${column}->>${locale}, ''), ${column}->>'en', '')`;
}

function normalizedText(text: SQL): SQL {
  return sql`regexp_replace(
    translate(
      regexp_replace(lower(${text}), '[ً-ٰٟ]', '', 'g'),
      'إأآٱةىئؤ', 'ااااهييو'
    ),
    '(^|\\s)ال', '\\1', 'g'
  )`;
}

/**
 * Deterministic scored search over `catalog.*` only (no cross-schema JOIN, no raw `FROM`/`JOIN`).
 * When `params.inStockOnly` is true, callers supply `params.inStockVariantIds` from `@findeg/inventory`.
 */
export async function executeCatalogScoredSearchRaw(
  input: {
    term: string;
    normalizedTerm: string;
    locale: string;
    params: CatalogSearchQueryRawParams;
  },
  executor?: CatalogExecutor,
): Promise<CatalogSearchScoreRowRaw[]> {
  if (!input.term) return [];
  const { categoryId, brandId, minPrice, maxPrice, inStockOnly, inStockVariantIds } = input.params;
  if (inStockOnly && inStockVariantIds && inStockVariantIds.length === 0) {
    return [];
  }

  const exec = await resolveCatalogExecutor(executor);
  const conditions: SQL[] = [eq(products.isActive, true)];

  if (categoryId) {
    const catRows = await exec
      .select({ path: categories.path })
      .from(categories)
      .where(eq(categories.id, categoryId))
      .limit(1);
    const cat = catRows.at(0);
    if (!cat) return [];
    conditions.push(like(categories.path, `${cat.path}%`));
  }

  if (brandId) {
    conditions.push(eq(products.brandId, brandId));
  }

  if (minPrice != null) {
    const minPriceVariants = alias(productVariants, 'pv_min_price');
    conditions.push(
      exists(
        exec
          .select({ one: sql<number>`1` })
          .from(minPriceVariants)
          .where(
            and(
              eq(minPriceVariants.productId, products.id),
              gte(minPriceVariants.basePrice, String(minPrice)),
            ),
          ),
      ),
    );
  }

  if (maxPrice != null) {
    const maxPriceVariants = alias(productVariants, 'pv_max_price');
    conditions.push(
      exists(
        exec
          .select({ one: sql<number>`1` })
          .from(maxPriceVariants)
          .where(
            and(
              eq(maxPriceVariants.productId, products.id),
              lte(maxPriceVariants.basePrice, String(maxPrice)),
            ),
          ),
      ),
    );
  }

  if (inStockOnly && inStockVariantIds) {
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
              inArray(inStockVariants.id, inStockVariantIds),
            ),
          ),
      ),
    );
  }

  const likePattern = `%${escapeLike(input.normalizedTerm)}%`;
  const name = normalizedText(localizedText(products.localizedName, input.locale));
  const description = normalizedText(localizedText(products.localizedDescription, input.locale));
  const categoryName = normalizedText(localizedText(categories.localizedName, input.locale));

  const scoreOf = sql<number>`greatest(
    case when ${name} = ${input.normalizedTerm} then 1.0 else 0 end,
    case when ${name} like ${likePattern} then 0.8 else 0 end,
    case when ${description} like ${likePattern} then 0.8 else 0 end,
    case when lower(${productVariants.sku}) like ${likePattern} then 0.9 else 0 end,
    case when ${categoryName} like ${likePattern} then 0.7 else 0 end
  )`;

  const rows = await exec
    .select({
      productId: products.id,
      score: sql<number>`max(${scoreOf})`.mapWith(Number),
    })
    .from(products)
    .innerJoin(
      productVariants,
      and(eq(productVariants.productId, products.id), eq(productVariants.isActive, true)),
    )
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(and(...conditions))
    .groupBy(products.id)
    .having(sql`max(${scoreOf}) > 0`)
    .orderBy(desc(sql`max(${scoreOf})`), asc(products.id));

  return rows.map((row) => ({
    productId: row.productId,
    score: row.score,
  }));
}

/**
 * Prefix autocomplete over active products and categories using typed Drizzle queries only.
 */
export async function getCatalogSuggestionsRaw(
  input: {
    query: string;
    normalizedTerm: string;
    locale: string;
  },
  executor?: CatalogExecutor,
): Promise<{
  products: CatalogSearchSuggestionProductRaw[];
  categories: CatalogSearchSuggestionCategoryRaw[];
}> {
  const exec = await resolveCatalogExecutor(executor);
  const prefixPattern = `${escapeLike(input.normalizedTerm)}%`;
  const productName = localizedText(products.localizedName, input.locale);
  const categoryName = localizedText(categories.localizedName, input.locale);

  const [productRows, categoryRows] = await Promise.all([
    exec
      .select({ id: products.id, name: sql<string>`${productName}` })
      .from(products)
      .where(and(eq(products.isActive, true), like(normalizedText(productName), prefixPattern)))
      .orderBy(asc(products.id))
      .limit(5),
    exec
      .select({
        id: categories.id,
        slug: categories.slug,
        name: sql<string>`${categoryName}`,
      })
      .from(categories)
      .where(and(eq(categories.isActive, true), like(normalizedText(categoryName), prefixPattern)))
      .orderBy(asc(categories.sortOrder), asc(categories.id))
      .limit(3),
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

  return {
    products: productRows.map((row) => ({
      id: row.id,
      name: row.name,
      imageUrl: imageByProductId.get(row.id),
    })),
    categories: categoryRows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
    })),
  };
}
