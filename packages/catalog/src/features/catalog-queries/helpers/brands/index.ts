import { desc, eq, sql } from 'drizzle-orm';
import { brands, products } from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';

export type BrandRow = typeof brands.$inferSelect;

export interface BrandWithProductCount extends BrandRow {
  productCount?: number;
}

export interface BrandCreateInput {
  slug: string;
  logoUrl?: string | null;
  isActive?: boolean;
  localizedName: Record<string, string>;
  localizedDescription?: Record<string, string> | null;
}

export interface BrandUpdateInput {
  slug?: string;
  logoUrl?: string | null;
  isActive?: boolean;
  localizedName?: Record<string, string>;
  localizedDescription?: Record<string, string> | null;
}

export async function getAll(executor?: CatalogExecutor): Promise<BrandWithProductCount[]> {
  const exec = await resolveCatalogExecutor(executor);
  const productCountSubquery = exec
    .select({
      brandId: products.brandId,
      count: sql<number>`count(*)`.as('count'),
    })
    .from(products)
    .groupBy(products.brandId)
    .as('pc');

  const dbBrands = await exec
    .select({
      brand: brands,
      productCount: sql<number>`coalesce(${productCountSubquery.count}, 0)`,
    })
    .from(brands)
    .leftJoin(productCountSubquery, eq(brands.id, productCountSubquery.brandId))
    .orderBy(desc(brands.createdAt));

  return dbBrands.map(({ brand, productCount }) => ({
    ...brand,
    productCount,
  }));
}

export async function getById(id: number, executor?: CatalogExecutor): Promise<BrandRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(brands).where(eq(brands.id, id));
  return rows.at(0) ?? null;
}

export async function getBySlug(
  slug: string,
  executor?: CatalogExecutor,
): Promise<BrandRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(brands).where(eq(brands.slug, slug));
  return rows.at(0) ?? null;
}

export async function create(
  data: BrandCreateInput,
  executor?: CatalogExecutor,
): Promise<BrandRow> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .insert(brands)
    .values({
      slug: data.slug,
      logoUrl: data.logoUrl || null,
      isActive: data.isActive ?? true,
      localizedName: data.localizedName,
      localizedDescription: data.localizedDescription || null,
    })
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error('Failed to insert brand');
  return row;
}

export async function update(
  id: number,
  data: BrandUpdateInput,
  executor?: CatalogExecutor,
): Promise<BrandRow> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .update(brands)
    .set({
      slug: data.slug,
      logoUrl: data.logoUrl,
      isActive: data.isActive,
      localizedName: data.localizedName,
      localizedDescription: data.localizedDescription,
      updatedAt: new Date(),
    })
    .where(eq(brands.id, id))
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error(`Brand ${String(id)} not found`);
  return row;
}

export async function deleteById(id: number, executor?: CatalogExecutor): Promise<void> {
  const exec = await resolveCatalogExecutor(executor);
  await exec.delete(brands).where(eq(brands.id, id));
}

export async function count(executor?: CatalogExecutor): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select({ count: sql<number>`count(*)` }).from(brands);
  return rows.at(0)?.count ?? 0;
}

export async function countProductsByBrandId(
  id: number,
  executor?: CatalogExecutor,
): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ count: sql<number>`count(*)` })
    .from(products)
    .where(eq(products.brandId, id));
  return rows.at(0)?.count ?? 0;
}
