import { eq } from 'drizzle-orm';
import { productTags, tags } from '@findeg/db/schema/catalog';
import {
  resolveCatalogExecutor,
  withCatalogTransaction,
  type CatalogExecutor,
} from '../../../../helpers/database';

export type TagRow = typeof tags.$inferSelect;
export type CreateTagInput = typeof tags.$inferInsert;

export async function getAllTags(executor?: CatalogExecutor): Promise<TagRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(tags).orderBy(tags.group, tags.key);
}

export async function getTagsByGroup(group: string, executor?: CatalogExecutor): Promise<TagRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(tags).where(eq(tags.group, group)).orderBy(tags.key);
}

export async function getTagById(id: number, executor?: CatalogExecutor): Promise<TagRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(tags).where(eq(tags.id, id)).limit(1);
  return rows.at(0) ?? null;
}

export async function createTag(
  input: CreateTagInput,
  executor?: CatalogExecutor,
): Promise<TagRow> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.insert(tags).values(input).returning();
  const row = rows.at(0);
  if (!row) throw new Error('Failed to create tag');
  return row;
}

export async function updateTag(
  id: number,
  input: Partial<CreateTagInput>,
  executor?: CatalogExecutor,
): Promise<TagRow> {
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

export async function deleteTag(id: number, executor?: CatalogExecutor): Promise<void> {
  const exec = await resolveCatalogExecutor(executor);
  await exec.delete(tags).where(eq(tags.id, id));
}

export async function getTagsForProduct(
  productId: number,
  executor?: CatalogExecutor,
): Promise<TagRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({ tag: tags })
    .from(productTags)
    .innerJoin(tags, eq(productTags.tagId, tags.id))
    .where(eq(productTags.productId, productId));
  return results.map((r) => r.tag);
}

export async function setProductTags(
  productId: number,
  tagIds: number[],
  executor?: CatalogExecutor,
): Promise<void> {
  const run = async (tx: CatalogExecutor) => {
    await tx.delete(productTags).where(eq(productTags.productId, productId));
    if (tagIds.length > 0) {
      await tx.insert(productTags).values(tagIds.map((tagId) => ({ productId, tagId })));
    }
  };
  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function getProductIdsByTag(
  tagId: number,
  executor?: CatalogExecutor,
): Promise<number[]> {
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({ productId: productTags.productId })
    .from(productTags)
    .where(eq(productTags.tagId, tagId));
  return results.map((r) => r.productId);
}
