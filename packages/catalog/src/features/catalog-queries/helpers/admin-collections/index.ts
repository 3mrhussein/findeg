import { asc, eq } from 'drizzle-orm';
import { collections, collectionTags, tags } from '@findeg/db/schema/catalog';
import type { ID } from '@findeg/db/types';
import {
  resolveCatalogExecutor,
  withCatalogTransaction,
  type CatalogExecutor,
} from '../../../../helpers/database';

export async function getCollectionsAll(
  options?: { includeInactive?: boolean },
  executor?: CatalogExecutor,
) {
  const exec = await resolveCatalogExecutor(executor);
  const baseQuery = exec.select().from(collections);
  if (!options?.includeInactive) {
    return baseQuery.where(eq(collections.isActive, true)).orderBy(asc(collections.sortOrder));
  }
  return baseQuery.orderBy(asc(collections.sortOrder));
}

export async function getCollectionByIdWithTags(id: ID, executor?: CatalogExecutor) {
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

export async function getCollectionBySlug(slug: string, executor?: CatalogExecutor) {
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
  input: typeof collections.$inferInsert,
  executor?: CatalogExecutor,
) {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.insert(collections).values(input).returning();
  const row = rows.at(0);
  if (!row) throw new Error('Failed to create collection');
  return row;
}

export async function updateCollection(
  id: ID,
  input: Partial<typeof collections.$inferInsert>,
  executor?: CatalogExecutor,
) {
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

export async function deleteCollection(id: ID, executor?: CatalogExecutor): Promise<void> {
  const exec = await resolveCatalogExecutor(executor);
  await exec.delete(collections).where(eq(collections.id, id));
}

export async function setCollectionTags(
  collectionId: ID,
  tagIds: ID[],
  executor?: CatalogExecutor,
): Promise<void> {
  const run = async (tx: CatalogExecutor) => {
    await tx.delete(collectionTags).where(eq(collectionTags.collectionId, collectionId));
    if (tagIds.length > 0) {
      await tx.insert(collectionTags).values(
        tagIds.map((tagId) => ({
          collectionId,
          tagId,
        })),
      );
    }
  };
  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function updateCollectionSortOrders(
  items: { id: ID; sortOrder: number }[],
  executor?: CatalogExecutor,
): Promise<void> {
  const run = async (tx: CatalogExecutor) => {
    for (const item of items) {
      await tx
        .update(collections)
        .set({ sortOrder: item.sortOrder, updatedAt: new Date() })
        .where(eq(collections.id, item.id));
    }
  };
  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function checkCollectionSlugAvailable(
  slug: string,
  excludeId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ id: collections.id })
    .from(collections)
    .where(eq(collections.slug, slug))
    .limit(1);
  const existing = rows.at(0);
  if (!existing) return true;
  return excludeId !== undefined && existing.id === excludeId;
}
