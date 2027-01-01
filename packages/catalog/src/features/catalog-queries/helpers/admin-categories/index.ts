import { asc, count, eq, isNull, like, or, sql } from 'drizzle-orm';
import { categories, products } from '@findeg/db/schema/catalog';
import type { ID } from '@findeg/db/types';
import {
  resolveCatalogExecutor,
  withCatalogTransaction,
  type CatalogExecutor,
} from '../../../../helpers/database';

export type DbCategory = typeof categories.$inferSelect;

export async function getCategoryById(id: ID, executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(categories).where(eq(categories.id, id)).limit(1);
  return rows.at(0) ?? null;
}

export async function getAllCategories(executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(categories).orderBy(asc(categories.sortOrder));
}

export async function getCategoryBySlug(slug: string, executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(categories).where(eq(categories.slug, slug)).limit(1);
  return rows.at(0) ?? null;
}

export async function getCategoryRoots(executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select()
    .from(categories)
    .where(or(isNull(categories.parentId), eq(categories.depth, 0)))
    .orderBy(asc(categories.sortOrder));
}

export async function getCategoryChildren(parentId: ID, executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select()
    .from(categories)
    .where(eq(categories.parentId, parentId))
    .orderBy(asc(categories.sortOrder));
}

export async function getCategoryDescendants(categoryId: ID, executor?: CatalogExecutor) {
  const parent = await getCategoryById(categoryId, executor);
  if (!parent || !parent.path) return [];
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select()
    .from(categories)
    .where(like(categories.path, `${parent.path}%`))
    .orderBy(asc(categories.depth), asc(categories.sortOrder));

  return results.filter((c) => c.id !== categoryId);
}

export async function getCategoryByPath(path: string, executor?: CatalogExecutor) {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(categories).where(eq(categories.path, path)).limit(1);
  return rows.at(0) ?? null;
}

export async function countCategories(executor?: CatalogExecutor): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select({ value: count() }).from(categories);
  return rows.at(0)?.value ?? 0;
}

export async function getCategoryProductCount(
  categoryId: ID,
  executor?: CatalogExecutor,
): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ value: count() })
    .from(products)
    .where(eq(products.categoryId, categoryId));
  return rows.at(0)?.value ?? 0;
}

export async function createCategory(
  input: typeof categories.$inferInsert,
  executor?: CatalogExecutor,
) {
  const run = async (tx: CatalogExecutor) => {
    let path = '/';
    let depth = 0;

    if (input.parentId) {
      const parentRows = await tx
        .select()
        .from(categories)
        .where(eq(categories.id, input.parentId))
        .limit(1);
      const parent = parentRows.at(0);
      if (parent) {
        path = `${parent.path}${String(parent.id)}/`;
        depth = parent.depth + 1;
      }
    }

    const inserted = await tx
      .insert(categories)
      .values({
        slug: input.slug,
        localizedName: input.localizedName ?? {},
        localizedDescription: input.localizedDescription ?? {},
        parentId: input.parentId || null,
        icon: input.icon || null,
        sortOrder: input.sortOrder || 0,
        isActive: input.isActive ?? true,
        path,
        depth,
      })
      .returning();
    const newCategory = inserted.at(0);
    if (!newCategory) throw new Error('Failed to insert category');

    const inclusivePath =
      path === '/' ? `/${String(newCategory.id)}/` : `${path}${String(newCategory.id)}/`;
    const updatedRows = await tx
      .update(categories)
      .set({ path: inclusivePath })
      .where(eq(categories.id, newCategory.id))
      .returning();
    const finalCategory = updatedRows.at(0);
    if (!finalCategory) throw new Error('Failed to finalize category path');
    return finalCategory;
  };

  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function updateCategory(
  id: ID,
  input: Partial<typeof categories.$inferInsert>,
  executor?: CatalogExecutor,
) {
  const run = async (tx: CatalogExecutor) => {
    const existingRows = await tx.select().from(categories).where(eq(categories.id, id)).limit(1);
    const existing = existingRows.at(0);
    if (!existing) throw new Error('Category not found');

    let newPath = existing.path;
    let newDepth = existing.depth;

    if (input.parentId !== existing.parentId) {
      let parentPath = '/';
      let parentDepth = 0;

      if (input.parentId) {
        const parentRows = await tx
          .select()
          .from(categories)
          .where(eq(categories.id, input.parentId))
          .limit(1);
        const parent = parentRows.at(0);
        if (parent) {
          parentPath = parent.path;
          parentDepth = parent.depth;
        }
      }
      newPath = parentPath === '/' ? `/${String(id)}/` : `${parentPath}${String(id)}/`;
      newDepth = parentDepth + 1;
      const depthDelta = newDepth - existing.depth;

      await tx
        .update(categories)
        .set({
          path: sql`replace(${categories.path}, ${existing.path}, ${newPath})`,
          depth: sql`${categories.depth} + ${depthDelta}`,
        })
        .where(like(categories.path, `${existing.path}%`));
    }

    const updatedRows = await tx
      .update(categories)
      .set({
        slug: input.slug,
        localizedName: input.localizedName ?? {},
        localizedDescription: input.localizedDescription ?? {},
        parentId: input.parentId || null,
        icon: input.icon || null,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        isActive: input.isActive ?? existing.isActive,
        path: newPath,
        depth: newDepth,
        updatedAt: new Date(),
      })
      .where(eq(categories.id, id))
      .returning();
    const updated = updatedRows.at(0);
    if (!updated) throw new Error('Category not found');
    return updated;
  };

  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function reorderCategories(
  items: { id: ID; sortOrder: number }[],
  executor?: CatalogExecutor,
): Promise<void> {
  const run = async (tx: CatalogExecutor) => {
    for (const item of items) {
      await tx
        .update(categories)
        .set({ sortOrder: item.sortOrder })
        .where(eq(categories.id, item.id));
    }
  };
  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function deleteCategory(id: ID, executor?: CatalogExecutor): Promise<void> {
  const exec = await resolveCatalogExecutor(executor);
  await exec.delete(categories).where(eq(categories.id, id));
}
