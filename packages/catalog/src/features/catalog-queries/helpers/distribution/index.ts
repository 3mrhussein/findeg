import { desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { categories, products } from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';

export const categoryDistributionRawSchema = z.array(
  z.object({
    categoryId: z.coerce.string(),
    localizedName: z.record(z.string(), z.string()).nullable(),
    slug: z.string(),
    productCount: z.number(),
  }),
);

export type CategoryDistributionRaw = z.infer<typeof categoryDistributionRawSchema>;

export async function getCategoryDistributionRaw(
  limit: number = 6,
  executor?: CatalogExecutor,
): Promise<CategoryDistributionRaw> {
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({
      categoryId: categories.id,
      localizedName: categories.localizedName,
      slug: categories.slug,
      productCount: sql<number>`cast(count(${products.id}) as integer)`,
    })
    .from(categories)
    .leftJoin(products, eq(categories.id, products.categoryId))
    .groupBy(categories.id, categories.localizedName, categories.slug)
    .orderBy(desc(sql`count(${products.id})`))
    .limit(limit);

  return categoryDistributionRawSchema.parse(results);
}
