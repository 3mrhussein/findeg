import { asc, eq, inArray, like, or } from 'drizzle-orm';
import { brands, categories, products, productVariants } from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';
import { SEARCH_REBUILD_BATCH_SIZE } from '../../constants';
import type { SearchRefreshSummary } from '../../types';
import { buildProductSearchFields, escapeLikePattern } from '../fields';

async function refreshProductBatch(
  productIds: readonly number[],
  exec: CatalogExecutor,
): Promise<number> {
  if (productIds.length === 0) return 0;

  const productRows = await exec
    .select({
      id: products.id,
      localizedName: products.localizedName,
      localizedDescription: products.localizedDescription,
      localizedLongDescription: products.localizedLongDescription,
      brandId: products.brandId,
      categoryId: products.categoryId,
    })
    .from(products)
    .where(inArray(products.id, [...productIds]));

  if (productRows.length === 0) return 0;

  const foundProductIds = productRows.map((row) => row.id);
  const brandIds = Array.from(
    new Set(productRows.map((row) => row.brandId).filter((id): id is number => id !== null)),
  );
  const categoryIds = Array.from(
    new Set(productRows.map((row) => row.categoryId).filter((id): id is number => id !== null)),
  );

  const [variantRows, brandRows, categoryRows] = await Promise.all([
    exec
      .select({
        productId: productVariants.productId,
        sku: productVariants.sku,
        localizedLabel: productVariants.localizedLabel,
      })
      .from(productVariants)
      .where(inArray(productVariants.productId, foundProductIds)),
    brandIds.length > 0
      ? exec
          .select({ id: brands.id, localizedName: brands.localizedName })
          .from(brands)
          .where(inArray(brands.id, brandIds))
      : Promise.resolve([]),
    categoryIds.length > 0
      ? exec
          .select({ id: categories.id, localizedName: categories.localizedName })
          .from(categories)
          .where(inArray(categories.id, categoryIds))
      : Promise.resolve([]),
  ]);

  const brandById = new Map(brandRows.map((row) => [row.id, row.localizedName]));
  const categoryById = new Map(categoryRows.map((row) => [row.id, row.localizedName]));
  const variantsByProductId = new Map<number, typeof variantRows>();
  for (const variant of variantRows) {
    const existing = variantsByProductId.get(variant.productId);
    if (existing) {
      existing.push(variant);
    } else {
      variantsByProductId.set(variant.productId, [variant]);
    }
  }

  for (const product of productRows) {
    const variants = variantsByProductId.get(product.id) ?? [];
    const fields = buildProductSearchFields({
      localizedName: product.localizedName,
      localizedDescription: product.localizedDescription,
      localizedLongDescription: product.localizedLongDescription,
      skus: variants.map((variant) => variant.sku),
      brandName: product.brandId !== null ? brandById.get(product.brandId) : null,
      categoryName: product.categoryId !== null ? categoryById.get(product.categoryId) : null,
      variantLabels: variants.map((variant) => variant.localizedLabel),
    });

    await exec
      .update(products)
      .set({
        searchName: fields.searchName,
        searchText: fields.searchText,
      })
      .where(eq(products.id, product.id));
  }

  return productRows.length;
}

/**
 * Recomputes and writes `search_name` and `search_text` for a single product.
 */
export async function refreshSearchForProduct(
  productId: number,
  executor?: CatalogExecutor,
): Promise<SearchRefreshSummary> {
  const exec = await resolveCatalogExecutor(executor);
  const updatedCount = await refreshProductBatch([productId], exec);
  return { updatedCount };
}

/**
 * Recomputes and writes `search_name` and `search_text` for every product under a brand.
 */
export async function refreshSearchForBrand(
  brandId: number,
  executor?: CatalogExecutor,
): Promise<SearchRefreshSummary> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ id: products.id })
    .from(products)
    .where(eq(products.brandId, brandId));

  if (rows.length === 0) return { updatedCount: 0 };
  let updatedCount = 0;
  for (let i = 0; i < rows.length; i += SEARCH_REBUILD_BATCH_SIZE) {
    const batchIds = rows.slice(i, i + SEARCH_REBUILD_BATCH_SIZE).map((row) => row.id);
    updatedCount += await refreshProductBatch(batchIds, exec);
  }
  return { updatedCount };
}

/**
 * Recomputes and writes `search_name` and `search_text` for every product in a category
 * and its descendant categories.
 */
export async function refreshSearchForCategory(
  categoryId: number,
  executor?: CatalogExecutor,
): Promise<SearchRefreshSummary> {
  const exec = await resolveCatalogExecutor(executor);
  const catRows = await exec
    .select({ id: categories.id, path: categories.path })
    .from(categories)
    .where(eq(categories.id, categoryId))
    .limit(1);

  const rootCategory = catRows.at(0);
  if (!rootCategory) return { updatedCount: 0 };

  const descendantRows = await exec
    .select({ id: categories.id })
    .from(categories)
    .where(
      or(
        eq(categories.id, rootCategory.id),
        like(categories.path, `${escapeLikePattern(rootCategory.path)}%`),
      ),
    );

  const categoryIds = descendantRows.map((row) => row.id);
  if (categoryIds.length === 0) return { updatedCount: 0 };

  const productRows = await exec
    .select({ id: products.id })
    .from(products)
    .where(inArray(products.categoryId, categoryIds));

  if (productRows.length === 0) return { updatedCount: 0 };
  let updatedCount = 0;
  for (let i = 0; i < productRows.length; i += SEARCH_REBUILD_BATCH_SIZE) {
    const batchIds = productRows.slice(i, i + SEARCH_REBUILD_BATCH_SIZE).map((row) => row.id);
    updatedCount += await refreshProductBatch(batchIds, exec);
  }
  return { updatedCount };
}

/**
 * Recomputes and writes `search_name` and `search_text` across the entire catalogue in batches.
 */
export async function rebuildSearchIndex(
  executor?: CatalogExecutor,
): Promise<SearchRefreshSummary> {
  const exec = await resolveCatalogExecutor(executor);
  const allRows = await exec.select({ id: products.id }).from(products).orderBy(asc(products.id));
  if (allRows.length === 0) return { updatedCount: 0 };

  let updatedCount = 0;
  for (let i = 0; i < allRows.length; i += SEARCH_REBUILD_BATCH_SIZE) {
    const batchIds = allRows.slice(i, i + SEARCH_REBUILD_BATCH_SIZE).map((row) => row.id);
    updatedCount += await refreshProductBatch(batchIds, exec);
  }
  return { updatedCount };
}
