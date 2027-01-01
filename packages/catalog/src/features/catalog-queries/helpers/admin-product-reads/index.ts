import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  notExists,
  or,
  sql,
  type Column,
  type SQL,
} from 'drizzle-orm';
import {
  attributes,
  brands,
  categories,
  products,
  productTags,
  productVariants,
  tags,
  variantAttributes,
  variantImages,
} from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';
import type {
  AdminProductListQueryFilters,
  AdminProductListQueryResult,
  StockTotalsByVariantIdsPort,
} from './types';

export type {
  AdminProductListQueryFilters,
  AdminProductListQueryResult,
  AdminProductListRowRaw,
  StockTotalsByVariantIdsPort,
} from './types';

/**
 * Loads one product with its variants, images, attributes, and tags using parallel typed
 * Drizzle `select()` queries (no `.query.*` relational API).
 */
export async function getAdminProductForEditRaw(id: number, executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  const productRows = await exec.select().from(products).where(eq(products.id, id)).limit(1);
  const product = productRows.at(0);
  if (!product) return null;

  const [variantRows, productTagRows] = await Promise.all([
    exec
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, id))
      .orderBy(asc(productVariants.sortOrder)),
    exec
      .select({ productTag: productTags, tag: tags })
      .from(productTags)
      .innerJoin(tags, eq(tags.id, productTags.tagId))
      .where(eq(productTags.productId, id)),
  ]);

  const variantIds = variantRows.map((v) => v.id);
  const [imageRows, attributeRows] =
    variantIds.length > 0
      ? await Promise.all([
          exec
            .select()
            .from(variantImages)
            .where(inArray(variantImages.variantId, variantIds))
            .orderBy(asc(variantImages.displayOrder)),
          exec
            .select({ variantAttribute: variantAttributes, definition: attributes })
            .from(variantAttributes)
            .innerJoin(attributes, eq(attributes.id, variantAttributes.attributeId))
            .where(inArray(variantAttributes.variantId, variantIds)),
        ])
      : [[], []];

  const imagesByVariant = new Map<number, (typeof imageRows)[number][]>();
  for (const image of imageRows) {
    const bucket = imagesByVariant.get(image.variantId) ?? [];
    bucket.push(image);
    imagesByVariant.set(image.variantId, bucket);
  }

  const attributesByVariant = new Map<
    number,
    Array<
      (typeof attributeRows)[number]['variantAttribute'] & {
        definition: (typeof attributeRows)[number]['definition'];
      }
    >
  >();
  for (const row of attributeRows) {
    const bucket = attributesByVariant.get(row.variantAttribute.variantId) ?? [];
    bucket.push({ ...row.variantAttribute, definition: row.definition });
    attributesByVariant.set(row.variantAttribute.variantId, bucket);
  }

  return {
    ...product,
    variants: variantRows.map((variant) => ({
      ...variant,
      images: imagesByVariant.get(variant.id) ?? [],
      attributes: attributesByVariant.get(variant.id) ?? [],
    })),
    tags: productTagRows.map((row) => ({ ...row.productTag, tag: row.tag })),
  };
}

function buildWhereClauses(exec: CatalogExecutor, filters: AdminProductListQueryFilters): SQL[] {
  const clauses: SQL[] = [];

  if (filters.search) {
    const pattern = `%${filters.search}%`;
    const skuMatch = exec
      .select({ one: sql<number>`1` })
      .from(productVariants)
      .where(and(eq(productVariants.productId, products.id), ilike(productVariants.sku, pattern)));
    clauses.push(
      or(
        ilike(sql<string>`${products.localizedName}->>'en'`, pattern),
        ilike(sql<string>`${products.localizedName}->>'ar'`, pattern),
        exists(skuMatch),
      ) as SQL,
    );
  }

  if (filters.categoryIds?.length) {
    clauses.push(inArray(products.categoryId, filters.categoryIds));
  }

  if (filters.brandIds?.length) {
    clauses.push(inArray(products.brandId, filters.brandIds));
  }

  if (filters.status) {
    clauses.push(eq(products.isActive, filters.status === 'active'));
  }

  if (filters.completeness) {
    const hasImages = exec
      .select({ one: sql<number>`1` })
      .from(productVariants)
      .innerJoin(variantImages, eq(variantImages.variantId, productVariants.id))
      .where(eq(productVariants.productId, products.id));
    const hasPrice = exec
      .select({ one: sql<number>`1` })
      .from(productVariants)
      .where(and(eq(productVariants.productId, products.id), gt(productVariants.basePrice, '0')));

    switch (filters.completeness) {
      case 'no-category':
        clauses.push(isNull(products.categoryId));
        break;
      case 'draft':
        clauses.push(eq(products.isActive, false));
        break;
      case 'no-images':
        clauses.push(notExists(hasImages));
        break;
      case 'no-price':
        clauses.push(notExists(hasPrice));
        break;
      case 'complete':
        clauses.push(
          and(
            isNotNull(products.categoryId),
            eq(products.isActive, true),
            exists(hasImages),
            exists(hasPrice),
          ) as SQL,
        );
        break;
    }
  }

  return clauses;
}

async function computeStockByProduct(
  exec: CatalogExecutor,
  productIds: number[],
  getStockTotalsByVariantIds?: StockTotalsByVariantIdsPort,
): Promise<Map<number, number>> {
  const stockByProduct = new Map<number, number>();
  if (!getStockTotalsByVariantIds || productIds.length === 0) return stockByProduct;

  const variantRows = await exec
    .select({ id: productVariants.id, productId: productVariants.productId })
    .from(productVariants)
    .where(inArray(productVariants.productId, productIds));

  const variantIds = variantRows.map((row) => row.id);
  if (variantIds.length === 0) return stockByProduct;

  const stockByVariant = await getStockTotalsByVariantIds(variantIds);
  for (const row of variantRows) {
    const prev = stockByProduct.get(row.productId) ?? 0;
    stockByProduct.set(row.productId, prev + (stockByVariant.get(row.id) ?? 0));
  }
  return stockByProduct;
}

/**
 * Queries a paginated list of admin products using typed Drizzle queries over `catalog.*` only.
 * Stock totals are batch-hydrated through the optional `getStockTotalsByVariantIds` port.
 */
export async function getAdminProductsListRaw(
  filters: AdminProductListQueryFilters,
  executor?: CatalogExecutor,
  getStockTotalsByVariantIds?: StockTotalsByVariantIdsPort,
): Promise<AdminProductListQueryResult> {
  const exec = await resolveCatalogExecutor(executor);
  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? 20;
  const offset = (page - 1) * pageSize;

  const whereClauses = buildWhereClauses(exec, filters);
  const where = whereClauses.length > 0 ? and(...whereClauses) : undefined;

  let pageProductIds: number[] | null = null;
  let total = 0;
  let precomputedStock = new Map<number, number>();

  if (filters.sortBy === 'stock' && getStockTotalsByVariantIds) {
    const matching = await exec
      .select({ id: products.id, updatedAt: products.updatedAt })
      .from(products)
      .where(where)
      .orderBy(desc(products.updatedAt), desc(products.id));
    total = matching.length;
    if (total === 0) return { rows: [], total: 0, page, pageSize };

    precomputedStock = await computeStockByProduct(
      exec,
      matching.map((row) => row.id),
      getStockTotalsByVariantIds,
    );
    const dir = filters.sortDir === 'asc' ? 1 : -1;
    const sorted = [...matching].sort((a, b) => {
      const diff = (precomputedStock.get(a.id) ?? 0) - (precomputedStock.get(b.id) ?? 0);
      if (diff !== 0) return diff * dir;
      return b.updatedAt.getTime() - a.updatedAt.getTime() || b.id - a.id;
    });
    pageProductIds = sorted.slice(offset, offset + pageSize).map((row) => row.id);
    if (pageProductIds.length === 0) return { rows: [], total, page, pageSize };
  }

  const defaultVariantSub = exec
    .selectDistinctOn([productVariants.productId], {
      productId: productVariants.productId,
      sku: productVariants.sku,
      basePrice: productVariants.basePrice,
    })
    .from(productVariants)
    .orderBy(
      productVariants.productId,
      desc(productVariants.isDefault),
      asc(productVariants.sortOrder),
      asc(productVariants.id),
    )
    .as('dv_stats');

  const variantStatsSub = exec
    .select({
      productId: productVariants.productId,
      minPrice: sql<string | null>`min(${productVariants.basePrice})`.as('min_price'),
      variantCount: count(productVariants.id).as('v_count'),
    })
    .from(productVariants)
    .groupBy(productVariants.productId)
    .as('pv_stats');

  const imageStatsSub = exec
    .select({
      productId: productVariants.productId,
      imageCount: count(variantImages.id).as('img_count'),
    })
    .from(productVariants)
    .leftJoin(variantImages, eq(variantImages.variantId, productVariants.id))
    .groupBy(productVariants.productId)
    .as('img_stats');

  const thumbSub = exec
    .selectDistinctOn([productVariants.productId], {
      productId: productVariants.productId,
      url: variantImages.url,
    })
    .from(variantImages)
    .innerJoin(productVariants, eq(productVariants.id, variantImages.variantId))
    .orderBy(
      productVariants.productId,
      desc(productVariants.isDefault),
      asc(variantImages.displayOrder),
      asc(variantImages.id),
    )
    .as('thumb_stats');

  let orderBy: SQL | Column = desc(products.updatedAt);
  if (filters.sortBy) {
    const dir = filters.sortDir === 'asc' ? asc : desc;
    switch (filters.sortBy) {
      case 'name':
        orderBy = dir(sql<string>`${products.localizedName}->>'en'`);
        break;
      case 'price':
        orderBy = dir(variantStatsSub.minPrice);
        break;
      case 'updatedAt':
      case 'stock':
      default:
        orderBy = dir(products.updatedAt);
        break;
    }
  }

  const baseSelect = exec
    .select({
      id: products.id,
      localizedName: products.localizedName,
      categoryId: products.categoryId,
      categoryName: sql<string | null>`${categories.localizedName}->>'en'`,
      brandId: products.brandId,
      brandName: sql<string | null>`${brands.localizedName}->>'en'`,
      isActive: products.isActive,
      updatedAt: products.updatedAt,
      defaultVariantSku: defaultVariantSub.sku,
      defaultVariantPrice: defaultVariantSub.basePrice,
      variantCount: sql<number>`coalesce(${variantStatsSub.variantCount}, 0)`,
      hasImages: sql<boolean>`coalesce(${imageStatsSub.imageCount}, 0) > 0`,
      thumbnailUrl: thumbSub.url,
    })
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .leftJoin(brands, eq(products.brandId, brands.id))
    .leftJoin(defaultVariantSub, eq(products.id, defaultVariantSub.productId))
    .leftJoin(variantStatsSub, eq(products.id, variantStatsSub.productId))
    .leftJoin(imageStatsSub, eq(products.id, imageStatsSub.productId))
    .leftJoin(thumbSub, eq(products.id, thumbSub.productId));

  let mainRows;
  if (pageProductIds !== null) {
    const unorderedRows = await baseSelect.where(inArray(products.id, pageProductIds));
    const rowById = new Map(unorderedRows.map((row) => [row.id, row]));
    mainRows = pageProductIds
      .map((id) => rowById.get(id))
      .filter((row): row is NonNullable<typeof row> => row !== undefined);
  } else {
    const [fetchedRows, totalRows] = await Promise.all([
      baseSelect.where(where).orderBy(orderBy).limit(pageSize).offset(offset),
      exec
        .select({ total: count(products.id) })
        .from(products)
        .where(where),
    ]);
    mainRows = fetchedRows;
    total = totalRows.at(0)?.total ?? 0;
    precomputedStock = await computeStockByProduct(
      exec,
      mainRows.map((row) => row.id),
      getStockTotalsByVariantIds,
    );
  }

  return {
    rows: mainRows.map((row) => ({
      id: row.id,
      localizedName: row.localizedName,
      categoryId: row.categoryId,
      categoryName: row.categoryName ?? null,
      brandId: row.brandId,
      brandName: row.brandName ?? null,
      isActive: row.isActive,
      updatedAt: row.updatedAt,
      defaultVariantSku: row.defaultVariantSku ?? null,
      defaultVariantPrice: row.defaultVariantPrice != null ? Number(row.defaultVariantPrice) : null,
      variantCount: row.variantCount,
      totalStock: precomputedStock.get(row.id) ?? 0,
      hasImages: row.hasImages,
      thumbnailUrl: row.thumbnailUrl ?? null,
    })),
    total,
    page,
    pageSize,
  };
}
