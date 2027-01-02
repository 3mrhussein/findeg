import { count, eq } from 'drizzle-orm';
import { brands, products } from '@findeg/db/schema/catalog';
import { assertInvariant, err, ok, type Result } from '@findeg/domain-errors';
import { withCatalogTransaction, type CatalogTransaction } from '../../../../helpers/database';
import type { BrandInput } from '../../../catalog-brand-input';
import { translationMapBy } from '../../../catalog-locale';
import { recordCatalogMutation, type CatalogActor } from '../../../events';
import { refreshSearchForBrand } from '../../../search';
import { CATALOG_ERROR_CODES } from '../../constants';
import type { BrandCommandInput, CatalogCommandOptions, CatalogErrorCode } from '../../types';
import { commandNow, toBrandAuditSnapshot, type BrandRow } from '../shared';

export async function createBrand(
  actor: CatalogActor,
  input: BrandInput,
  options?: CatalogCommandOptions,
): Promise<Result<BrandRow, CatalogErrorCode>> {
  const slug = input.slug.trim();
  const now = commandNow(options?.now);
  const run = async (tx: CatalogTransaction): Promise<Result<BrandRow, CatalogErrorCode>> => {
    const existingSlug = await tx
      .select({ id: brands.id })
      .from(brands)
      .where(eq(brands.slug, slug))
      .limit(1);
    if (existingSlug.at(0)) {
      return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'brand', slug });
    }

    const inserted = await tx
      .insert(brands)
      .values({
        slug,
        logoUrl: input.logoUrl || null,
        isActive: input.isActive,
        localizedName: translationMapBy((locale) =>
          locale === 'en' ? input.nameEn : input.nameAr,
        ),
        localizedDescription: translationMapBy((locale) =>
          locale === 'en' ? input.descriptionEn : input.descriptionAr,
        ),
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const created = inserted.at(0);
    assertInvariant(created, 'Failed to insert brand');

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'brand',
      entityId: String(created.id),
      action: 'create',
      newValues: toBrandAuditSnapshot(created),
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

export async function updateBrand(
  actor: CatalogActor,
  id: number,
  input: BrandCommandInput,
  options?: CatalogCommandOptions,
): Promise<Result<BrandRow, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (tx: CatalogTransaction): Promise<Result<BrandRow, CatalogErrorCode>> => {
    const existingRows = await tx.select().from(brands).where(eq(brands.id, id)).for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'brand', id });
    }

    const nextSlug = input.slug !== undefined ? input.slug.trim() : existing.slug;
    if (!nextSlug) {
      return err(CATALOG_ERROR_CODES.INVALID_INPUT, { field: 'slug' });
    }
    if (nextSlug !== existing.slug) {
      const conflict = await tx
        .select({ id: brands.id })
        .from(brands)
        .where(eq(brands.slug, nextSlug))
        .limit(1);
      if (conflict.at(0) && conflict.at(0)?.id !== id) {
        return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'brand', slug: nextSlug });
      }
    }

    const localizedName =
      input.nameEn !== undefined || input.nameAr !== undefined
        ? translationMapBy((locale) =>
            locale === 'en'
              ? (input.nameEn ?? existing.localizedName.en ?? '')
              : (input.nameAr ?? existing.localizedName.ar ?? ''),
          )
        : existing.localizedName;
    const localizedDescription =
      input.descriptionEn !== undefined || input.descriptionAr !== undefined
        ? translationMapBy((locale) =>
            locale === 'en'
              ? (input.descriptionEn ?? existing.localizedDescription?.en ?? '')
              : (input.descriptionAr ?? existing.localizedDescription?.ar ?? ''),
          )
        : existing.localizedDescription;

    const updatedRows = await tx
      .update(brands)
      .set({
        slug: nextSlug,
        logoUrl: input.logoUrl !== undefined ? input.logoUrl || null : existing.logoUrl,
        isActive: input.isActive ?? existing.isActive,
        localizedName,
        localizedDescription,
        updatedAt: now,
      })
      .where(eq(brands.id, id))
      .returning();
    const updated = updatedRows.at(0);
    assertInvariant(updated, `Brand ${String(id)} disappeared during update`);

    await refreshSearchForBrand(id, tx);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'brand',
      entityId: String(id),
      action: 'update',
      oldValues: toBrandAuditSnapshot(existing),
      newValues: toBrandAuditSnapshot(updated),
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

export async function deleteBrand(
  actor: CatalogActor,
  id: number,
  options?: CatalogCommandOptions,
): Promise<Result<{ brandId: number }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ brandId: number }, CatalogErrorCode>> => {
    const existingRows = await tx.select().from(brands).where(eq(brands.id, id)).for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'brand', id });
    }

    const countRows = await tx
      .select({ value: count() })
      .from(products)
      .where(eq(products.brandId, id));
    const productCount = countRows.at(0)?.value ?? 0;
    if (productCount > 0) {
      return err(CATALOG_ERROR_CODES.BRAND_IN_USE, { brandId: id, productCount });
    }

    await tx.delete(brands).where(eq(brands.id, id));

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'brand',
      entityId: String(id),
      action: 'delete',
      oldValues: toBrandAuditSnapshot(existing),
      scope: 'taxonomy',
      productIds: [],
      now,
    });

    return ok({ brandId: id });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function toggleBrandStatus(
  actor: CatalogActor,
  id: number,
  options?: CatalogCommandOptions,
): Promise<Result<BrandRow, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (tx: CatalogTransaction): Promise<Result<BrandRow, CatalogErrorCode>> => {
    const existingRows = await tx.select().from(brands).where(eq(brands.id, id)).for('update');
    const existing = existingRows.at(0);
    if (!existing) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'brand', id });
    }

    const nextIsActive = !existing.isActive;
    const updatedRows = await tx
      .update(brands)
      .set({ isActive: nextIsActive, updatedAt: now })
      .where(eq(brands.id, id))
      .returning();
    const updated = updatedRows.at(0);
    assertInvariant(updated, `Brand ${String(id)} disappeared during status toggle`);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'brand',
      entityId: String(id),
      action: 'update',
      oldValues: toBrandAuditSnapshot(existing),
      newValues: toBrandAuditSnapshot(updated),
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
