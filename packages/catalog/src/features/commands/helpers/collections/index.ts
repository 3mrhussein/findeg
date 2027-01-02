import { eq } from 'drizzle-orm';
import { collections, collectionTags } from '@findeg/db/schema/catalog';
import { assertInvariant, err, ok, type Result } from '@findeg/domain-errors';
import { withCatalogTransaction, type CatalogTransaction } from '../../../../helpers/database';
import type { CollectionInput } from '../../../catalog-collection-input';
import { recordCatalogMutation, type CatalogActor } from '../../../events';
import { CATALOG_ERROR_CODES } from '../../constants';
import type { CatalogCommandOptions, CatalogErrorCode, CollectionCommandInput } from '../../types';
import { commandNow } from '../shared';

type CollectionRow = typeof collections.$inferSelect;

function toCollectionAuditSnapshot(row: CollectionRow, tagIds?: readonly number[]) {
  return {
    id: row.id,
    slug: row.slug,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    ...(tagIds !== undefined ? { tagIds: [...tagIds] } : {}),
  };
}

export async function createCollection(
  actor: CatalogActor,
  input: CollectionInput,
  options?: CatalogCommandOptions,
): Promise<Result<CollectionRow, CatalogErrorCode>> {
  const slug = input.slug.trim();
  const tagIds = [...new Set(input.tagIds)];
  const now = commandNow(options?.now);

  const run = async (tx: CatalogTransaction): Promise<Result<CollectionRow, CatalogErrorCode>> => {
    const conflict = await tx
      .select({ id: collections.id })
      .from(collections)
      .where(eq(collections.slug, slug))
      .limit(1);
    if (conflict.at(0)) {
      return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'collection', slug });
    }

    const inserted = await tx
      .insert(collections)
      .values({
        slug,
        localizedTitle: input.localizedTitle,
        localizedSubtitle: input.localizedSubtitle ?? null,
        heroImageUrl: input.heroImageUrl || null,
        sortOrder: input.sortOrder,
        isActive: input.isActive,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const created = inserted.at(0);
    assertInvariant(created, 'Failed to insert collection');

    if (tagIds.length > 0) {
      await tx
        .insert(collectionTags)
        .values(tagIds.map((tagId) => ({ collectionId: created.id, tagId })));
    }

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'collection',
      entityId: String(created.id),
      action: 'create',
      newValues: toCollectionAuditSnapshot(created, tagIds),
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok(created);
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function updateCollection(
  actor: CatalogActor,
  id: number,
  input: CollectionCommandInput,
  options?: CatalogCommandOptions,
): Promise<Result<CollectionRow, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (tx: CatalogTransaction): Promise<Result<CollectionRow, CatalogErrorCode>> => {
    const existingRows = await tx
      .select()
      .from(collections)
      .where(eq(collections.id, id))
      .for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'collection', id });
    }

    const nextSlug = input.slug !== undefined ? input.slug.trim() : existing.slug;
    if (!nextSlug) {
      return err(CATALOG_ERROR_CODES.INVALID_INPUT, { field: 'slug' });
    }
    if (nextSlug !== existing.slug) {
      const conflict = await tx
        .select({ id: collections.id })
        .from(collections)
        .where(eq(collections.slug, nextSlug))
        .limit(1);
      if (conflict.at(0) && conflict.at(0)?.id !== id) {
        return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'collection', slug: nextSlug });
      }
    }

    const updatedRows = await tx
      .update(collections)
      .set({
        slug: nextSlug,
        localizedTitle: input.localizedTitle ?? existing.localizedTitle,
        localizedSubtitle:
          input.localizedSubtitle !== undefined
            ? input.localizedSubtitle
            : existing.localizedSubtitle,
        heroImageUrl:
          input.heroImageUrl !== undefined ? input.heroImageUrl || null : existing.heroImageUrl,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        isActive: input.isActive ?? existing.isActive,
        updatedAt: now,
      })
      .where(eq(collections.id, id))
      .returning();
    const updated = updatedRows.at(0);
    assertInvariant(updated, `Collection ${String(id)} disappeared during update`);

    const uniqueTagIds = input.tagIds !== undefined ? [...new Set(input.tagIds)] : undefined;
    if (uniqueTagIds !== undefined) {
      await tx.delete(collectionTags).where(eq(collectionTags.collectionId, id));
      if (uniqueTagIds.length > 0) {
        await tx
          .insert(collectionTags)
          .values(uniqueTagIds.map((tagId) => ({ collectionId: id, tagId })));
      }
    }

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'collection',
      entityId: String(id),
      action: 'update',
      oldValues: toCollectionAuditSnapshot(existing),
      newValues: toCollectionAuditSnapshot(updated, uniqueTagIds),
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok(updated);
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function deleteCollection(
  actor: CatalogActor,
  id: number,
  options?: CatalogCommandOptions,
): Promise<Result<{ collectionId: number }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ collectionId: number }, CatalogErrorCode>> => {
    const existingRows = await tx
      .select()
      .from(collections)
      .where(eq(collections.id, id))
      .for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'collection', id });
    }

    await tx.delete(collections).where(eq(collections.id, id));

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'collection',
      entityId: String(id),
      action: 'delete',
      oldValues: toCollectionAuditSnapshot(existing),
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok({ collectionId: id });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function reorderCollections(
  actor: CatalogActor,
  items: readonly { readonly id: number; readonly sortOrder: number }[],
  options?: CatalogCommandOptions,
): Promise<Result<{ count: number }, CatalogErrorCode>> {
  if (items.length === 0) return ok({ count: 0 });
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ count: number }, CatalogErrorCode>> => {
    for (const item of items) {
      await tx
        .update(collections)
        .set({ sortOrder: item.sortOrder, updatedAt: now })
        .where(eq(collections.id, item.id));
    }

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'collection',
      entityId: 'multiple',
      action: 'reorder',
      newValues: { items: items.map((item) => ({ id: item.id, sortOrder: item.sortOrder })) },
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok({ count: items.length });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}
