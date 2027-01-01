import { sql } from 'drizzle-orm';
import { brands, categories, products } from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';

export async function getProductCountRaw(executor?: CatalogExecutor): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select({ count: sql<number>`cast(count(*) as integer)` }).from(products);
  return rows.at(0)?.count ?? 0;
}

export async function getCategoryCountRaw(executor?: CatalogExecutor): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ count: sql<number>`cast(count(*) as integer)` })
    .from(categories);
  return rows.at(0)?.count ?? 0;
}

export async function getBrandCountRaw(executor?: CatalogExecutor): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select({ count: sql<number>`cast(count(*) as integer)` }).from(brands);
  return rows.at(0)?.count ?? 0;
}
