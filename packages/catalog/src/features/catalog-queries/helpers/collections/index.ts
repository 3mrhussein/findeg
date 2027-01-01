import { asc, eq } from 'drizzle-orm';
import { collections, collectionTags, tags } from '@findeg/db/schema/catalog';
import {
  resolveCatalogExecutor,
  withCatalogTransaction,
  type CatalogExecutor,
} from '../../../../helpers/database';

export type CollectionRow = typeof collections.$inferSelect;
export type CreateCollectionInput = typeof collections.$inferInsert;
export type TagRow = typeof tags.$inferSelect;

export async function getAllCollections(
  options?: { includeInactive?: boolean },
  executor?: CatalogExecutor,
): Promise<CollectionRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  const baseQuery = exec.select().from(collections);
  if (!options?.includeInactive) {
    return baseQuery.where(eq(collections.isActive, true)).orderBy(asc(collections.sortOrder));
  }
  return baseQuery.orderBy(asc(collections.sortOrder));
}

export async function getCollectionById(
  id: number,
  executor?: CatalogExecutor,
): Promise<CollectionRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(collections).where(eq(collections.id, id)).limit(1);
  return rows.at(0) ?? null;
}

export async function getCollectionBySlug(
  slug: string,
  executor?: CatalogExecutor,
): Promise<CollectionRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(collections).where(eq(collections.slug, slug)).limit(1);
  return rows.at(0) ?? null;
}

export async function getCollectionWithTags(
  id: number,
  executor?: CatalogExecutor,
): Promise<(CollectionRow & { tags: TagRow[] }) | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(collections).where(eq(collections.id, id)).limit(1);
  const collection = rows.at(0);
  if (!collection) return null;

  const tagResults = await exec
    .select({ tag: tags })
    .from(collectionTags)
    .innerJoin(tags, eq(collectionTags.tagId, tags.id))
    .where(eq(collectionTags.collectionId, collection.id));

  return { ...collection, tags: tagResults.map((r) => r.tag) };
}

export async function getCollectionBySlugWithTags(
  slug: string,
  executor?: CatalogExecutor,
): Promise<(CollectionRow & { tags: TagRow[] }) | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(collections).where(eq(collections.slug, slug)).limit(1);
  const collection = rows.at(0);
  if (!collection) return null;

  const tagResults = await exec
    .select({ tag: tags })
    .from(collectionTags)
    .innerJoin(tags, eq(collectionTags.tagId, tags.id))
    .where(eq(collectionTags.collectionId, collection.id));

  return { ...collection, tags: tagResults.map((r) => r.tag) };
}

export async function createCollection(
  input: CreateCollectionInput,
  executor?: CatalogExecutor,
): Promise<CollectionRow> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.insert(collections).values(input).returning();
  const row = rows.at(0);
  if (!row) throw new Error('Failed to create collection');
  return row;
}

export async function updateCollection(
  id: number,
  input: Partial<CreateCollectionInput>,
  executor?: CatalogExecutor,
): Promise<CollectionRow> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .update(collections)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(collections.id, id))
    .returning();
  const row = rows.at(0);
  if (!row) throw new Error(`Collection ${String(id)} not found`);
  return row;
}

export async function deleteCollection(id: number, executor?: CatalogExecutor): Promise<void> {
  const exec = await resolveCatalogExecutor(executor);
  await exec.delete(collections).where(eq(collections.id, id));
}

export async function setCollectionTags(
  collectionId: number,
  tagIds: number[],
  executor?: CatalogExecutor,
): Promise<void> {
  const run = async (tx: CatalogExecutor) => {
    await tx.delete(collectionTags).where(eq(collectionTags.collectionId, collectionId));
    if (tagIds.length > 0) {
      await tx.insert(collectionTags).values(tagIds.map((tagId) => ({ collectionId, tagId })));
    }
  };
  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function getCollectionTagIds(
  collectionId: number,
  executor?: CatalogExecutor,
): Promise<number[]> {
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({ tagId: collectionTags.tagId })
    .from(collectionTags)
    .where(eq(collectionTags.collectionId, collectionId));
  return results.map((r) => r.tagId);
}
