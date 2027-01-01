import { asc, count, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import { categories, products } from '@findeg/db/schema/catalog';
import {
  resolveCatalogExecutor,
  withCatalogTransaction,
  type CatalogExecutor,
} from '../../../../helpers/database';

export type CategoryRow = typeof categories.$inferSelect;

export interface CategoryInput {
  slug: string;
  translations?: Array<{ language: string; name: string; description?: string }>;
  parentId?: number | null;
  icon?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export async function getById(id: number, executor?: CatalogExecutor): Promise<CategoryRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(categories).where(eq(categories.id, id)).limit(1);
  return rows.at(0) ?? null;
}

export async function getAll(executor?: CatalogExecutor): Promise<CategoryRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(categories).orderBy(asc(categories.sortOrder));
}

export async function getBySlug(
  slug: string,
  executor?: CatalogExecutor,
): Promise<CategoryRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(categories).where(eq(categories.slug, slug)).limit(1);
  return rows.at(0) ?? null;
}

export async function getByPath(
  path: string,
  executor?: CatalogExecutor,
): Promise<CategoryRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(categories).where(eq(categories.path, path)).limit(1);
  return rows.at(0) ?? null;
}

export async function getTree(executor?: CatalogExecutor): Promise<CategoryRow[]> {
  return getAll(executor);
}

export async function getRoots(executor?: CatalogExecutor): Promise<CategoryRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select()
    .from(categories)
    .where(or(isNull(categories.parentId), eq(categories.depth, 0)))
    .orderBy(asc(categories.sortOrder));
}

export async function getChildren(
  parentId: number,
  executor?: CatalogExecutor,
): Promise<CategoryRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select()
    .from(categories)
    .where(eq(categories.parentId, parentId))
    .orderBy(asc(categories.sortOrder));
}

export async function getProductCounts(
  categoryIds: number[],
  executor?: CatalogExecutor,
): Promise<Map<number, number>> {
  if (categoryIds.length === 0) return new Map();
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({
      categoryId: products.categoryId,
      count: count(),
    })
    .from(products)
    .where(inArray(products.categoryId, categoryIds))
    .groupBy(products.categoryId);

  const counts = new Map<number, number>();
  for (const row of results) {
    if (row.categoryId !== null) {
      counts.set(row.categoryId, row.count);
    }
  }
  return counts;
}

export async function getDescendants(
  categoryId: number,
  executor?: CatalogExecutor,
): Promise<CategoryRow[]> {
  const parent = await getById(categoryId, executor);
  if (!parent || !parent.path) return [];
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select()
    .from(categories)
    .where(like(categories.path, `${parent.path}%`))
    .orderBy(asc(categories.depth), asc(categories.sortOrder));

  return results.filter((c) => c.id !== categoryId);
}

export async function create(
  input: CategoryInput,
  executor?: CatalogExecutor,
): Promise<CategoryRow> {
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
        path = `${parent.path}/${String(parent.id)}`;
        depth = parent.depth + 1;
      }
    }

    const inserted = await tx
      .insert(categories)
      .values({
        slug: input.slug,
        localizedName: Object.fromEntries(
          (input.translations ?? []).map((t) => [t.language, t.name]),
        ),
        localizedDescription: Object.fromEntries(
          (input.translations ?? [])
            .filter((t) => Boolean(t.description))
            .map((t) => [t.language, t.description as string]),
        ),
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
      path === '/' ? `/${String(newCategory.id)}/` : `${path}/${String(newCategory.id)}/`;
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

export async function update(
  id: number,
  input: CategoryInput,
  executor?: CatalogExecutor,
): Promise<CategoryRow> {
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
        localizedName: Object.fromEntries(
          (input.translations ?? []).map((t) => [t.language, t.name]),
        ),
        localizedDescription: Object.fromEntries(
          (input.translations ?? [])
            .filter((t) => Boolean(t.description))
            .map((t) => [t.language, t.description as string]),
        ),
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

export async function reorder(
  items: { id: number; sortOrder: number }[],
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

export async function deleteById(id: number, executor?: CatalogExecutor): Promise<void> {
  const exec = await resolveCatalogExecutor(executor);
  await exec.delete(categories).where(eq(categories.id, id));
}

export async function getCount(executor?: CatalogExecutor): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select({ value: count() }).from(categories);
  return rows.at(0)?.value ?? 0;
}

export async function getProductCount(
  categoryId: number,
  executor?: CatalogExecutor,
): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ value: count() })
    .from(products)
    .where(eq(products.categoryId, categoryId));
  return rows.at(0)?.value ?? 0;
}
