import { asc, count, eq, isNull, like, sql } from 'drizzle-orm';
import { categories } from '@findeg/db/schema/catalog';
import { canActivateCategory } from '@findeg/domain';
import { assertInvariant, err, ok, type Result } from '@findeg/domain-errors';
import { withCatalogTransaction, type CatalogTransaction } from '../../../../helpers/database';
import { recordCatalogMutation, type CatalogActor } from '../../../events';
import { refreshSearchForCategory } from '../../../search';
import { CATALOG_ERROR_CODES } from '../../constants';
import type { CatalogCommandOptions, CatalogErrorCode, CategoryCommandInput } from '../../types';
import { commandNow, toCategoryAuditSnapshot, type CategoryRow } from '../shared';

function resolveCategoryLocalized(
  input: CategoryCommandInput,
  fallback?: Pick<CategoryRow, 'localizedName' | 'localizedDescription'>,
): {
  localizedName: Record<string, string>;
  localizedDescription: Record<string, string>;
} {
  if (input.localizedName !== undefined || input.localizedDescription !== undefined) {
    return {
      localizedName: (input.localizedName ?? fallback?.localizedName ?? {}) as Record<
        string,
        string
      >,
      localizedDescription: (input.localizedDescription ??
        fallback?.localizedDescription ??
        {}) as Record<string, string>,
    };
  }
  if (input.translations !== undefined) {
    const localizedName: Record<string, string> = {};
    const localizedDescription: Record<string, string> = {};
    for (const t of input.translations) {
      localizedName[t.language] = t.name;
      if (t.description !== undefined && t.description !== '') {
        localizedDescription[t.language] = t.description;
      }
    }
    return { localizedName, localizedDescription };
  }
  return {
    localizedName: (fallback?.localizedName ?? {}) as Record<string, string>,
    localizedDescription: (fallback?.localizedDescription ?? {}) as Record<string, string>,
  };
}

export async function createCategory(
  actor: CatalogActor,
  input: CategoryCommandInput,
  options?: CatalogCommandOptions,
): Promise<Result<CategoryRow, CatalogErrorCode>> {
  const slug = input.slug?.trim();
  if (!slug) {
    return err(CATALOG_ERROR_CODES.INVALID_INPUT, { field: 'slug' });
  }

  const { localizedName, localizedDescription } = resolveCategoryLocalized(input);
  const isActive = input.isActive ?? true;
  if (isActive) {
    const gate = canActivateCategory({ localizedName, localizedDescription });
    if (!gate.ok) {
      return err(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED, { missing: gate.missing });
    }
  }

  const now = commandNow(options?.now);
  const run = async (tx: CatalogTransaction): Promise<Result<CategoryRow, CatalogErrorCode>> => {
    const existingSlug = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.slug, slug))
      .limit(1);
    if (existingSlug.at(0)) {
      return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'category', slug });
    }

    let parentPath = '/';
    let depth = 0;
    const parentId = input.parentId ?? null;
    if (parentId !== null) {
      const parentRows = await tx
        .select()
        .from(categories)
        .where(eq(categories.id, parentId))
        .limit(1);
      const parent = parentRows.at(0);
      if (!parent) {
        return err(CATALOG_ERROR_CODES.CATEGORY_NOT_FOUND, { categoryId: parentId });
      }
      parentPath = parent.path;
      depth = parent.depth + 1;
    }

    const inserted = await tx
      .insert(categories)
      .values({
        slug,
        localizedName,
        localizedDescription,
        parentId,
        icon: input.icon || null,
        sortOrder: input.sortOrder ?? 0,
        isActive,
        path: parentPath,
        depth,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const created = inserted.at(0);
    assertInvariant(created, 'Failed to insert category');

    const inclusivePath =
      parentPath === '/' ? `/${String(created.id)}/` : `${parentPath}${String(created.id)}/`;
    const finalizedRows = await tx
      .update(categories)
      .set({ path: inclusivePath })
      .where(eq(categories.id, created.id))
      .returning();
    const finalized = finalizedRows.at(0);
    assertInvariant(finalized, 'Failed to finalize category path');

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'category',
      entityId: String(finalized.id),
      action: 'create',
      newValues: toCategoryAuditSnapshot(finalized),
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok(finalized);
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function updateCategory(
  actor: CatalogActor,
  id: number,
  input: CategoryCommandInput,
  options?: CatalogCommandOptions,
): Promise<Result<CategoryRow, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (tx: CatalogTransaction): Promise<Result<CategoryRow, CatalogErrorCode>> => {
    const existingRows = await tx
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'category', id });
    }

    const nextSlug = input.slug !== undefined ? input.slug.trim() : existing.slug;
    if (!nextSlug) {
      return err(CATALOG_ERROR_CODES.INVALID_INPUT, { field: 'slug' });
    }
    if (nextSlug !== existing.slug) {
      const conflict = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.slug, nextSlug))
        .limit(1);
      if (conflict.at(0) && conflict.at(0)?.id !== id) {
        return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'category', slug: nextSlug });
      }
    }

    const { localizedName, localizedDescription } = resolveCategoryLocalized(input, existing);
    const nextIsActive = input.isActive ?? existing.isActive;
    if (nextIsActive) {
      const gate = canActivateCategory({ localizedName, localizedDescription });
      if (!gate.ok) {
        return err(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED, {
          categoryId: id,
          missing: gate.missing,
        });
      }
    }

    const nextParentId = input.parentId !== undefined ? input.parentId || null : existing.parentId;
    if (nextParentId === id) {
      return err(CATALOG_ERROR_CODES.INVALID_INPUT, {
        field: 'parentId',
        reason: 'self_parent',
      });
    }

    let newPath = existing.path;
    let newDepth = existing.depth;
    if (nextParentId !== existing.parentId) {
      let parentPath = '/';
      let parentDepth = -1;
      if (nextParentId !== null) {
        const parentRows = await tx
          .select()
          .from(categories)
          .where(eq(categories.id, nextParentId))
          .limit(1);
        const parent = parentRows.at(0);
        if (!parent) {
          return err(CATALOG_ERROR_CODES.CATEGORY_NOT_FOUND, { categoryId: nextParentId });
        }
        if (parent.path.startsWith(existing.path)) {
          return err(CATALOG_ERROR_CODES.INVALID_INPUT, {
            field: 'parentId',
            reason: 'cycle',
          });
        }
        parentPath = parent.path;
        parentDepth = parent.depth;
      }

      newPath = parentPath === '/' ? `/${String(id)}/` : `${parentPath}${String(id)}/`;
      newDepth = parentDepth + 1;
      const depthDelta = newDepth - existing.depth;

      await tx
        .update(categories)
        .set({
          path: sql`replace(${categories.path}, ${existing.path}, ${newPath})`,
          depth: sql`${categories.depth} + ${depthDelta}`,
          updatedAt: now,
        })
        .where(like(categories.path, `${existing.path}%`));
    }

    const updatedRows = await tx
      .update(categories)
      .set({
        slug: nextSlug,
        localizedName,
        localizedDescription,
        parentId: nextParentId,
        icon: input.icon !== undefined ? input.icon || null : existing.icon,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        isActive: nextIsActive,
        path: newPath,
        depth: newDepth,
        updatedAt: now,
      })
      .where(eq(categories.id, id))
      .returning();
    const updated = updatedRows.at(0);
    assertInvariant(updated, `Category ${String(id)} disappeared during update`);

    await refreshSearchForCategory(id, tx);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'category',
      entityId: String(id),
      action: 'update',
      oldValues: toCategoryAuditSnapshot(existing),
      newValues: toCategoryAuditSnapshot(updated),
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

export async function deleteCategory(
  actor: CatalogActor,
  id: number,
  options?: CatalogCommandOptions,
): Promise<Result<{ categoryId: number }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ categoryId: number }, CatalogErrorCode>> => {
    const existingRows = await tx
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'category', id });
    }

    const childRows = await tx
      .select({ value: count() })
      .from(categories)
      .where(eq(categories.parentId, id));
    if ((childRows.at(0)?.value ?? 0) > 0) {
      return err(CATALOG_ERROR_CODES.CATEGORY_HAS_CHILDREN, { categoryId: id });
    }

    await tx.delete(categories).where(eq(categories.id, id));

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'category',
      entityId: String(id),
      action: 'delete',
      oldValues: toCategoryAuditSnapshot(existing),
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok({ categoryId: id });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function reorderCategories(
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
        .update(categories)
        .set({ sortOrder: item.sortOrder, updatedAt: now })
        .where(eq(categories.id, item.id));
    }

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'category',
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

async function moveCategorySibling(
  actor: CatalogActor,
  id: number,
  direction: -1 | 1,
  options?: CatalogCommandOptions,
): Promise<Result<{ moved: boolean }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ moved: boolean }, CatalogErrorCode>> => {
    const existingRows = await tx
      .select()
      .from(categories)
      .where(eq(categories.id, id))
      .for('update');
    const target = existingRows.at(0);
    if (!target) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'category', id });
    }

    const siblings = await tx
      .select()
      .from(categories)
      .where(
        target.parentId === null
          ? isNull(categories.parentId)
          : eq(categories.parentId, target.parentId),
      )
      .orderBy(asc(categories.sortOrder), asc(categories.id))
      .for('update');

    const index = siblings.findIndex((s) => s.id === id);
    const neighborIndex = index + direction;
    if (index === -1 || neighborIndex < 0 || neighborIndex >= siblings.length) {
      return ok({ moved: false });
    }

    const neighbor = siblings[neighborIndex];
    const items = [
      { id: target.id, sortOrder: neighbor.sortOrder },
      { id: neighbor.id, sortOrder: target.sortOrder },
    ];
    for (const item of items) {
      await tx
        .update(categories)
        .set({ sortOrder: item.sortOrder, updatedAt: now })
        .where(eq(categories.id, item.id));
    }

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'category',
      entityId: String(id),
      action: direction === -1 ? 'move_up' : 'move_down',
      newValues: { items },
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok({ moved: true });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function moveCategoryUp(
  actor: CatalogActor,
  id: number,
  options?: CatalogCommandOptions,
): Promise<Result<{ moved: boolean }, CatalogErrorCode>> {
  return moveCategorySibling(actor, id, -1, options);
}

export async function moveCategoryDown(
  actor: CatalogActor,
  id: number,
  options?: CatalogCommandOptions,
): Promise<Result<{ moved: boolean }, CatalogErrorCode>> {
  return moveCategorySibling(actor, id, 1, options);
}
