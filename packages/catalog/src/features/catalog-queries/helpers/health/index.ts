import { and, eq, exists, gt, isNotNull, notExists, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  brands,
  categories,
  products,
  productVariants,
  variantImages,
} from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';

export const catalogHealthRawSchema = z.object({
  totalProducts: z.number(),
  missingCategory: z.number(),
  missingImages: z.number(),
  missingPrice: z.number(),
  draftProducts: z.number(),
  fullyComplete: z.number(),
  totalCategories: z.number(),
  totalBrands: z.number(),
});

export type CatalogHealthRaw = z.infer<typeof catalogHealthRawSchema>;

/**
 * Computes catalog completeness counts using typed Drizzle `exists` / `notExists` subqueries.
 */
export async function getCatalogHealthRaw(executor?: CatalogExecutor): Promise<CatalogHealthRaw> {
  const exec = await resolveCatalogExecutor(executor);

  const hasPositivePrice = exec
    .select({ one: sql<number>`1` })
    .from(productVariants)
    .where(and(eq(productVariants.productId, products.id), gt(productVariants.basePrice, '0')));

  const hasImages = exec
    .select({ one: sql<number>`1` })
    .from(productVariants)
    .innerJoin(variantImages, eq(variantImages.variantId, productVariants.id))
    .where(eq(productVariants.productId, products.id));

  const [countsRows, missingPriceRows, missingImagesRows, completeRows, categoryRows, brandRows] =
    await Promise.all([
      exec
        .select({
          total: sql<number>`cast(count(*) as integer)`,
          missingCategory: sql<number>`cast(sum(case when ${products.categoryId} is null then 1 else 0 end) as integer)`,
          draftProducts: sql<number>`cast(sum(case when ${products.isActive} = false then 1 else 0 end) as integer)`,
        })
        .from(products),
      exec
        .select({ count: sql<number>`cast(count(*) as integer)` })
        .from(products)
        .where(notExists(hasPositivePrice)),
      exec
        .select({ count: sql<number>`cast(count(*) as integer)` })
        .from(products)
        .where(notExists(hasImages)),
      exec
        .select({ count: sql<number>`cast(count(*) as integer)` })
        .from(products)
        .where(
          and(
            isNotNull(products.categoryId),
            eq(products.isActive, true),
            exists(hasPositivePrice),
            exists(hasImages),
          ),
        ),
      exec.select({ count: sql<number>`cast(count(*) as integer)` }).from(categories),
      exec.select({ count: sql<number>`cast(count(*) as integer)` }).from(brands),
    ]);

  const counts = countsRows.at(0);
  return catalogHealthRawSchema.parse({
    totalProducts: counts?.total ?? 0,
    missingCategory: counts?.missingCategory ?? 0,
    missingImages: missingImagesRows.at(0)?.count ?? 0,
    missingPrice: missingPriceRows.at(0)?.count ?? 0,
    draftProducts: counts?.draftProducts ?? 0,
    fullyComplete: completeRows.at(0)?.count ?? 0,
    totalCategories: categoryRows.at(0)?.count ?? 0,
    totalBrands: brandRows.at(0)?.count ?? 0,
  });
}
