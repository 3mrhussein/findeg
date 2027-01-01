import { eq, inArray } from 'drizzle-orm';
import { tags } from '@findeg/db/schema/catalog';
import { assertInvariant, err, ok, type Result } from '@findeg/domain-errors';
import { withCatalogTransaction, type CatalogTransaction } from '../../../../helpers/database';
import type { TagInput } from '../../../catalog-tag-input';
import { recordCatalogMutation, type CatalogActor } from '../../../events';
import { CATALOG_ERROR_CODES } from '../../constants';
import type { CatalogCommandOptions, CatalogErrorCode, TagCommandInput } from '../../types';
import { commandNow } from '../shared';

type TagRow = typeof tags.$inferSelect;

function toTagAuditSnapshot(row: TagRow) {
  return {
    id: row.id,
    group: row.group,
    key: row.key,
    slug: row.slug,
    scope: row.scope,
    isActive: row.isActive,
  };
}

export async function createTag(
  actor: CatalogActor,
  input: TagInput,
  options?: CatalogCommandOptions,
): Promise<Result<TagRow, CatalogErrorCode>> {
  const slug = input.slug.trim();
  const now = commandNow(options?.now);
  const run = async (tx: CatalogTransaction): Promise<Result<TagRow, CatalogErrorCode>> => {
    const conflict = await tx
      .select({ id: tags.id })
      .from(tags)
      .where(eq(tags.slug, slug))
      .limit(1);
    if (conflict.at(0)) {
      return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'tag', slug });
    }

    const inserted = await tx
      .insert(tags)
      .values({
        group: input.group,
        key: input.key,
        slug,
        icon: input.icon || null,
        color: input.color || null,
        isActive: input.isActive,
        scope: input.scope,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const created = inserted.at(0);
    assertInvariant(created, 'Failed to insert tag');

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'tag',
      entityId: String(created.id),
      action: 'create',
      newValues: toTagAuditSnapshot(created),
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

export async function updateTag(
  actor: CatalogActor,
  id: number,
  input: TagCommandInput,
  options?: CatalogCommandOptions,
): Promise<Result<TagRow, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (tx: CatalogTransaction): Promise<Result<TagRow, CatalogErrorCode>> => {
    const existingRows = await tx.select().from(tags).where(eq(tags.id, id)).for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'tag', id });
    }

    const nextSlug = input.slug !== undefined ? input.slug.trim() : existing.slug;
    if (!nextSlug) {
      return err(CATALOG_ERROR_CODES.INVALID_INPUT, { field: 'slug' });
    }
    if (nextSlug !== existing.slug) {
      const conflict = await tx
        .select({ id: tags.id })
        .from(tags)
        .where(eq(tags.slug, nextSlug))
        .limit(1);
      if (conflict.at(0) && conflict.at(0)?.id !== id) {
        return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'tag', slug: nextSlug });
      }
    }

    const updatedRows = await tx
      .update(tags)
      .set({
        group: input.group ?? existing.group,
        key: input.key ?? existing.key,
        slug: nextSlug,
        icon: input.icon !== undefined ? input.icon || null : existing.icon,
        color: input.color !== undefined ? input.color || null : existing.color,
        isActive: input.isActive ?? existing.isActive,
        scope: input.scope ?? existing.scope,
        updatedAt: now,
      })
      .where(eq(tags.id, id))
      .returning();
    const updated = updatedRows.at(0);
    assertInvariant(updated, `Tag ${String(id)} disappeared during update`);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'tag',
      entityId: String(id),
      action: 'update',
      oldValues: toTagAuditSnapshot(existing),
      newValues: toTagAuditSnapshot(updated),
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

export async function deleteTag(
  actor: CatalogActor,
  id: number,
  options?: CatalogCommandOptions,
): Promise<Result<{ tagId: number }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ tagId: number }, CatalogErrorCode>> => {
    const existingRows = await tx.select().from(tags).where(eq(tags.id, id)).for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'tag', id });
    }

    await tx.delete(tags).where(eq(tags.id, id));

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'tag',
      entityId: String(id),
      action: 'delete',
      oldValues: toTagAuditSnapshot(existing),
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok({ tagId: id });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function bulkDeleteTags(
  actor: CatalogActor,
  ids: readonly number[],
  options?: CatalogCommandOptions,
): Promise<Result<{ count: number }, CatalogErrorCode>> {
  const uniqueIds = [...new Set(ids)].sort((a, b) => a - b);
  if (uniqueIds.length === 0) return ok({ count: 0 });
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ count: number }, CatalogErrorCode>> => {
    const existing = await tx.select().from(tags).where(inArray(tags.id, uniqueIds)).for('update');
    await tx.delete(tags).where(inArray(tags.id, uniqueIds));

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'tag',
      entityId: 'multiple',
      action: 'bulk_delete',
      oldValues: { ids: existing.map((row) => row.id) },
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok({ count: existing.length });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function bulkUpdateTagStatus(
  actor: CatalogActor,
  input: { readonly ids: readonly number[]; readonly isActive: boolean },
  options?: CatalogCommandOptions,
): Promise<Result<{ count: number }, CatalogErrorCode>> {
  const uniqueIds = [...new Set(input.ids)].sort((a, b) => a - b);
  if (uniqueIds.length === 0) return ok({ count: 0 });
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ count: number }, CatalogErrorCode>> => {
    await tx
      .update(tags)
      .set({ isActive: input.isActive, updatedAt: now })
      .where(inArray(tags.id, uniqueIds));

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'tag',
      entityId: 'multiple',
      action: 'bulk_status_update',
      newValues: { ids: uniqueIds, isActive: input.isActive },
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok({ count: uniqueIds.length });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function toggleTagStatus(
  actor: CatalogActor,
  id: number,
  options?: CatalogCommandOptions,
): Promise<Result<TagRow, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (tx: CatalogTransaction): Promise<Result<TagRow, CatalogErrorCode>> => {
    const existingRows = await tx.select().from(tags).where(eq(tags.id, id)).for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'tag', id });
    }

    const updatedRows = await tx
      .update(tags)
      .set({ isActive: !existing.isActive, updatedAt: now })
      .where(eq(tags.id, id))
      .returning();
    const updated = updatedRows.at(0);
    assertInvariant(updated, `Tag ${String(id)} disappeared during status toggle`);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'tag',
      entityId: String(id),
      action: 'update',
      oldValues: toTagAuditSnapshot(existing),
      newValues: toTagAuditSnapshot(updated),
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
