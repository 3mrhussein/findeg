import { and, count, eq, inArray, ne } from 'drizzle-orm';
import { productTags, tags } from '@findeg/db/schema/catalog';
import type { ID } from '@findeg/db/types';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';

export async function checkTagSlugAvailableRaw(
  slug: string,
  excludeId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const where = excludeId ? and(eq(tags.slug, slug), ne(tags.id, excludeId)) : eq(tags.slug, slug);
  const rows = await exec.select({ value: count() }).from(tags).where(where);
  return (rows.at(0)?.value ?? 0) === 0;
}

export async function getTagProductCountRaw(
  tagId: number,
  executor?: CatalogExecutor,
): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ value: count() })
    .from(productTags)
    .where(eq(productTags.tagId, tagId));
  return rows.at(0)?.value ?? 0;
}

export async function getAllTags(executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(tags).orderBy(tags.group, tags.key);
}

export async function getTagById(id: ID, executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(tags).where(eq(tags.id, id)).limit(1);
  return rows.at(0) ?? null;
}

export async function listDistinctTagGroups(executor?: CatalogExecutor): Promise<string[]> {
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec.selectDistinct({ group: tags.group }).from(tags);
  return results.map((r) => r.group);
}

export async function createTag(input: typeof tags.$inferInsert, executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.insert(tags).values(input).returning();
  const row = rows.at(0);
  if (!row) throw new Error('Failed to create tag');
  return row;
}

export async function updateTag(
  id: ID,
  input: Partial<typeof tags.$inferInsert>,
  executor?: CatalogExecutor,
) {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .update(tags)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(tags.id, id))
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error(`Tag ${String(id)} not found`);
  return row;
}

export async function deleteTag(id: ID, executor?: CatalogExecutor): Promise<void> {
  const exec = await resolveCatalogExecutor(executor);
  await exec.delete(tags).where(eq(tags.id, id));
}

export async function bulkDeleteTags(ids: ID[], executor?: CatalogExecutor): Promise<void> {
  if (ids.length === 0) return;
  const exec = await resolveCatalogExecutor(executor);
  await exec.delete(tags).where(inArray(tags.id, ids));
}

export async function bulkUpdateTagStatus(
  ids: ID[],
  isActive: boolean,
  executor?: CatalogExecutor,
): Promise<void> {
  if (ids.length === 0) return;
  const exec = await resolveCatalogExecutor(executor);
  await exec.update(tags).set({ isActive, updatedAt: new Date() }).where(inArray(tags.id, ids));
}
