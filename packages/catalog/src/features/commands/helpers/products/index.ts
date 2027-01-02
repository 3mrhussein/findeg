import { eq, inArray } from 'drizzle-orm';
import {
  categories,
  products,
  productTags,
  productVariants,
  variantAttributes,
  variantImages,
} from '@findeg/db/schema/catalog';
import { type PackLinkVariantRef } from '@findeg/domain';
import { assertInvariant, err, ok, type Result } from '@findeg/domain-errors';
import { withCatalogTransaction, type CatalogTransaction } from '../../../../helpers/database';
import { asTranslationMap } from '../../../catalog-locale';
import { recordCatalogMutation, type CatalogActor } from '../../../events';
import { refreshSearchForProduct } from '../../../search';
import { CATALOG_ERROR_CODES } from '../../constants';
import type {
  CatalogErrorCode,
  CreateProductCommandInput,
  CreateVariantCommandInput,
  ProductCommandOptions,
  UpdateProductCommandInput,
  UpdateVariantCommandInput,
} from '../../types';
import {
  checkProductActivation,
  commandNow,
  deriveVariantKey,
  ensureBrandExists,
  ensureCategoryExists,
  extractStockHistoryVariantIds,
  hasStockHistoryForVariant,
  insertVariantAttributesInTx,
  insertVariantImagesInTx,
  normalizeSku,
  nullablePrice,
  toProductAuditSnapshot,
  validatePackRefs,
  validatePricePair,
  validateSkuAndPriceRows,
  type VariantRow,
} from '../shared';

function resolveCreateVariants(input: CreateProductCommandInput): CreateVariantCommandInput[] {
  if (input.pricingMode !== 'shared') return [...input.variants];
  return input.variants.map((variant) => ({
    ...variant,
    basePrice: input.sharedBasePrice ?? variant.basePrice,
    strikePrice:
      input.sharedStrikePrice !== undefined
        ? input.sharedStrikePrice
        : (variant.strikePrice ?? null),
    costPrice:
      input.sharedCostPrice !== undefined ? input.sharedCostPrice : (variant.costPrice ?? null),
  }));
}

function isExistingVariantUpdate(
  variant: UpdateVariantCommandInput | CreateVariantCommandInput,
): variant is UpdateVariantCommandInput {
  return 'id' in variant && typeof variant.id === 'number';
}

function normalizeSlug(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function insertVariantInTx(
  tx: CatalogTransaction,
  productId: number,
  variant: CreateVariantCommandInput,
  displayOrder: number,
  firstActivatedAt: Date | null,
): Promise<Result<number, CatalogErrorCode>> {
  const inserted = await tx
    .insert(productVariants)
    .values({
      productId,
      sku: normalizeSku(variant.sku),
      variantKey: deriveVariantKey(variant.attributes ?? []),
      localizedLabel: {
        en: variant.localizedLabel.en,
        ...(variant.localizedLabel.ar !== undefined ? { ar: variant.localizedLabel.ar } : {}),
      },
      sortOrder: variant.sortOrder ?? displayOrder,
      isDefault: variant.isDefault ?? false,
      isActive: variant.isActive ?? true,
      baseVariantId: variant.baseVariantId ?? null,
      baseUnitQuantity: variant.baseUnitQuantity ?? 1,
      basePrice: String(variant.basePrice),
      strikePrice: variant.strikePrice != null ? String(variant.strikePrice) : null,
      costPrice: variant.costPrice != null ? String(variant.costPrice) : null,
      weightGrams: variant.weightGrams ?? null,
      barcode: variant.barcode ?? null,
      ...(variant.mediaSet !== undefined && variant.mediaSet !== null
        ? { mediaSet: variant.mediaSet }
        : {}),
      firstActivatedAt,
    })
    .returning({ id: productVariants.id });

  const row = inserted.at(0);
  assertInvariant(row, 'Failed to insert product variant');
  await insertVariantImagesInTx(tx, row.id, variant.images ?? []);
  const attrResult = await insertVariantAttributesInTx(tx, row.id, variant.attributes ?? []);
  if (!attrResult.ok) return attrResult;
  return ok(row.id);
}

export async function createProduct(
  actor: CatalogActor,
  input: CreateProductCommandInput,
  options?: ProductCommandOptions,
): Promise<Result<{ productId: number }, CatalogErrorCode>> {
  const variants = resolveCreateVariants(input);
  const skuCheck = validateSkuAndPriceRows(
    variants.map((variant) => ({
      sku: variant.sku,
      basePrice: variant.basePrice,
      strikePrice: variant.strikePrice,
    })),
  );
  if (!skuCheck.ok) return skuCheck;

  const slug = normalizeSlug(input.slug) ?? null;
  const now = commandNow(options?.now);

  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ productId: number }, CatalogErrorCode>> => {
    const categoryResult = await ensureCategoryExists(tx, input.categoryId);
    if (!categoryResult.ok) return categoryResult;
    const brandResult = await ensureBrandExists(tx, input.brandId);
    if (!brandResult.ok) return brandResult;

    if (slug) {
      const slugMatch = await tx
        .select({ id: products.id })
        .from(products)
        .where(eq(products.slug, slug))
        .limit(1);
      if (slugMatch.at(0)) {
        return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'product', slug });
      }
    }

    const normalizedSkus = variants.map((v) => normalizeSku(v.sku));
    if (new Set(normalizedSkus).size !== normalizedSkus.length) {
      return err(CATALOG_ERROR_CODES.SKU_CONFLICT, {
        entity: 'variant',
        reason: 'duplicate_in_batch',
      });
    }
    if (normalizedSkus.length > 0) {
      const existingSku = await tx
        .select({ sku: productVariants.sku })
        .from(productVariants)
        .where(inArray(productVariants.sku, normalizedSkus))
        .limit(1);
      if (existingSku.at(0)) {
        return err(CATALOG_ERROR_CODES.SKU_CONFLICT, { sku: existingSku.at(0)?.sku });
      }
    }

    // Validate pack links on new variants before writing (new products have no pre-existing ids).
    const packCandidates: PackLinkVariantRef[] = variants
      .filter((v) => v.baseVariantId != null || (v.baseUnitQuantity ?? 1) !== 1)
      .map((v, idx) => ({
        id: -(idx + 1),
        productId: 0,
        baseVariantId: v.baseVariantId ?? null,
        baseUnitQuantity: v.baseUnitQuantity ?? 1,
      }));
    if (packCandidates.length > 0) {
      const packCheck = await validatePackRefs(tx, 0, packCandidates, []);
      if (!packCheck.ok) return packCheck;
    }

    const localizedDescription = input.localizedDescription ?? { en: '', ar: '' };
    const localizedLongDescription = input.localizedLongDescription ?? {};

    if (input.isActive) {
      const activation = checkProductActivation({
        slug,
        taxCategory: input.taxCategory ?? null,
        localizedName: input.localizedName,
        localizedDescription,
        localizedLongDescription,
        categoryIsActive: categoryResult.data ? categoryResult.data.isActive : null,
        variants: variants.map((v, idx) => ({
          id: -(idx + 1),
          isDefault: v.isDefault ?? false,
          status: (v.isActive ?? true) ? 'active' : 'inactive',
          localizedLabel: v.localizedLabel,
        })),
      });
      if (!activation.ok) return activation;
    }

    const inserted = await tx
      .insert(products)
      .values({
        localizedName: asTranslationMap(input.localizedName),
        localizedDescription: asTranslationMap(localizedDescription),
        localizedLongDescription: asTranslationMap(localizedLongDescription),
        slug,
        taxCategory: input.taxCategory ?? null,
        categoryId: input.categoryId ?? null,
        brandId: input.brandId ?? null,
        isActive: input.isActive,
        firstActivatedAt: input.isActive ? now : null,
      })
      .returning();

    const created = inserted.at(0);
    assertInvariant(created, 'Failed to create product');

    const tagIds = [...new Set(input.tagIds ?? [])];
    if (tagIds.length > 0) {
      await tx
        .insert(productTags)
        .values(tagIds.map((tagId) => ({ productId: created.id, tagId })));
    }

    for (let index = 0; index < variants.length; index++) {
      const variant = variants[index];
      const variantIsActive = variant.isActive ?? true;
      const insertedVariant = await insertVariantInTx(
        tx,
        created.id,
        variant,
        index,
        input.isActive && variantIsActive ? now : null,
      );
      if (!insertedVariant.ok) return insertedVariant;
    }

    await refreshSearchForProduct(created.id, tx);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product',
      entityId: String(created.id),
      action: 'create',
      newValues: { ...toProductAuditSnapshot(created), variantCount: variants.length, tagIds },
      scope: 'products',
      productIds: [created.id],
      now,
    });

    return ok({ productId: created.id });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

interface PlannedVariantUpdate {
  readonly input: UpdateVariantCommandInput;
  readonly existing: VariantRow;
  readonly nextSku: string;
  readonly nextBaseVariantId: number | null;
  readonly nextBaseUnitQuantity: number;
  readonly nextBasePrice: string;
  readonly nextStrikePrice: string | null;
  readonly nextIsActive: boolean;
  readonly nextIsDefault: boolean;
  readonly nextLabel: { en?: string; ar?: string };
}

export async function updateProduct(
  actor: CatalogActor,
  productId: number,
  input: UpdateProductCommandInput,
  options?: ProductCommandOptions,
): Promise<Result<{ productId: number }, CatalogErrorCode>> {
  const inputVariants = input.variants ?? [];
  const priceCheck = validateSkuAndPriceRows(
    inputVariants.map((variant) => ({
      sku: variant.sku,
      basePrice: input.pricingMode === 'shared' ? input.sharedBasePrice : variant.basePrice,
      strikePrice: input.pricingMode === 'shared' ? input.sharedStrikePrice : variant.strikePrice,
    })),
  );
  if (!priceCheck.ok) return priceCheck;

  const now = commandNow(options?.now);

  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ productId: number }, CatalogErrorCode>> => {
    const productRows = await tx
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .for('update');
    const existingProduct = productRows.at(0);
    if (!existingProduct) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'product', id: productId });
    }

    const nextCategoryId =
      input.categoryId !== undefined ? input.categoryId : existingProduct.categoryId;
    const categoryResult = await ensureCategoryExists(tx, nextCategoryId);
    if (!categoryResult.ok) return categoryResult;

    if (input.brandId !== undefined) {
      const brandResult = await ensureBrandExists(tx, input.brandId);
      if (!brandResult.ok) return brandResult;
    }

    const nextSlug =
      input.slug !== undefined ? (normalizeSlug(input.slug) ?? null) : existingProduct.slug;
    if (nextSlug && nextSlug !== existingProduct.slug) {
      const conflict = await tx
        .select({ id: products.id })
        .from(products)
        .where(eq(products.slug, nextSlug))
        .limit(1);
      if (conflict.at(0) && conflict.at(0)?.id !== productId) {
        return err(CATALOG_ERROR_CODES.SLUG_CONFLICT, { entity: 'product', slug: nextSlug });
      }
    }

    // Lock all variants for this product in deterministic ID order to serialize concurrent edits.
    const existingVariants = await tx
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, productId))
      .orderBy(productVariants.id)
      .for('update');
    const persisted = new Map<number, VariantRow>(existingVariants.map((row) => [row.id, row]));

    const deleteIds = [...new Set(input.variantsToDelete ?? [])].sort((a, b) => a - b);
    const deactivateIds = [...new Set(input.variantsToDeactivate ?? [])];

    const stockHistoryIdsToResolve = new Set<number>(deleteIds);
    for (const variant of inputVariants) {
      if (!isExistingVariantUpdate(variant)) continue;
      const row = persisted.get(variant.id);
      if (!row || row.firstActivatedAt !== null) continue;
      const nextBaseVariantId =
        variant.baseVariantId !== undefined ? variant.baseVariantId : row.baseVariantId;
      const nextBaseUnitQuantity =
        variant.baseUnitQuantity !== undefined ? variant.baseUnitQuantity : row.baseUnitQuantity;
      if (
        (variant.baseVariantId !== undefined && nextBaseVariantId !== row.baseVariantId) ||
        (variant.baseUnitQuantity !== undefined && nextBaseUnitQuantity !== row.baseUnitQuantity)
      ) {
        stockHistoryIdsToResolve.add(row.id);
      }
    }

    const inTxStockHistoryIds =
      stockHistoryIdsToResolve.size > 0 && options?.resolveVariantIdsWithStockHistory
        ? await options.resolveVariantIdsWithStockHistory(tx, [...stockHistoryIdsToResolve])
        : [];
    const inTxStockHistorySet = new Set<number>(inTxStockHistoryIds);
    const effectiveOptions: ProductCommandOptions | undefined =
      inTxStockHistorySet.size > 0
        ? {
            ...options,
            variantIdsWithStockHistory: new Set([
              ...(options?.variantIdsWithStockHistory ?? []),
              ...inTxStockHistorySet,
            ]),
          }
        : options;

    for (const id of deleteIds) {
      const row = persisted.get(id);
      if (!row) return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'variant', id });
      if (row.firstActivatedAt !== null) {
        return err(CATALOG_ERROR_CODES.CANNOT_DELETE_ACTIVATED, { entity: 'variant', id });
      }
      if (hasStockHistoryForVariant(id, effectiveOptions)) {
        return err(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY, { variantIds: [id] });
      }
    }

    for (const id of deactivateIds) {
      if (!persisted.has(id)) {
        return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'variant', id });
      }
    }

    // Track evolving state so multiple updates targeting the same variant validate sequentially.
    const plannedUpdates: PlannedVariantUpdate[] = [];
    const plannedCreates: CreateVariantCommandInput[] = [];
    const simulated = new Map<number, VariantRow>(persisted);
    const deleteSet = new Set(deleteIds);

    for (const id of deactivateIds) {
      const cur = simulated.get(id);
      if (cur) simulated.set(id, { ...cur, isActive: false });
    }

    for (const variant of inputVariants) {
      if (!isExistingVariantUpdate(variant)) {
        plannedCreates.push(variant);
        continue;
      }
      const cur = simulated.get(variant.id);
      if (!cur) {
        return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'variant', id: variant.id });
      }

      const nextSku = variant.sku !== undefined ? normalizeSku(variant.sku) : cur.sku;
      const nextBaseVariantId =
        variant.baseVariantId !== undefined ? variant.baseVariantId : cur.baseVariantId;
      const nextBaseUnitQuantity =
        variant.baseUnitQuantity !== undefined ? variant.baseUnitQuantity : cur.baseUnitQuantity;

      const lockedFields: string[] = [];
      if (cur.firstActivatedAt !== null) {
        if (variant.sku !== undefined && nextSku !== cur.sku) lockedFields.push('sku');
        if (variant.baseVariantId !== undefined && nextBaseVariantId !== cur.baseVariantId) {
          lockedFields.push('baseVariantId');
        }
        if (
          variant.baseUnitQuantity !== undefined &&
          nextBaseUnitQuantity !== cur.baseUnitQuantity
        ) {
          lockedFields.push('baseUnitQuantity');
        }
        if (lockedFields.length > 0) {
          return err(CATALOG_ERROR_CODES.FIELD_LOCKED_AFTER_ACTIVATION, {
            entity: 'variant',
            id: cur.id,
            fields: lockedFields,
          });
        }
      } else {
        const baseLinkChanged =
          (variant.baseVariantId !== undefined && nextBaseVariantId !== cur.baseVariantId) ||
          (variant.baseUnitQuantity !== undefined && nextBaseUnitQuantity !== cur.baseUnitQuantity);
        if (baseLinkChanged && hasStockHistoryForVariant(cur.id, effectiveOptions)) {
          return err(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY, { variantIds: [cur.id] });
        }
      }

      const nextBasePrice =
        variant.basePrice === undefined ? cur.basePrice : variant.basePrice.toFixed(2);
      const nextStrikePrice =
        variant.strikePrice === undefined
          ? cur.strikePrice
          : variant.strikePrice === null
            ? null
            : variant.strikePrice.toFixed(2);
      const pairResult = validatePricePair(nextBasePrice, nextStrikePrice);
      if (!pairResult.ok) return pairResult;

      if (variant.sku !== undefined && nextSku !== cur.sku) {
        const skuConflict = await tx
          .select({ id: productVariants.id })
          .from(productVariants)
          .where(eq(productVariants.sku, nextSku))
          .limit(1);
        if (skuConflict.at(0) && skuConflict.at(0)?.id !== cur.id) {
          return err(CATALOG_ERROR_CODES.SKU_CONFLICT, { sku: nextSku });
        }
      }

      const nextIsActive = variant.isActive ?? cur.isActive;
      const nextIsDefault = variant.isDefault ?? cur.isDefault;
      const nextLabel = variant.localizedLabel ?? cur.localizedLabel;

      simulated.set(cur.id, {
        ...cur,
        sku: nextSku,
        baseVariantId: nextBaseVariantId,
        baseUnitQuantity: nextBaseUnitQuantity,
        basePrice: nextBasePrice,
        strikePrice: nextStrikePrice,
        isActive: nextIsActive,
        isDefault: nextIsDefault,
        localizedLabel: nextLabel,
      });

      plannedUpdates.push({
        input: variant,
        existing: cur,
        nextSku,
        nextBaseVariantId,
        nextBaseUnitQuantity,
        nextBasePrice,
        nextStrikePrice,
        nextIsActive,
        nextIsDefault,
        nextLabel,
      });
    }

    // Build surviving + created pack refs and validate every pack link (including chained packs).
    const survivingRefs: PackLinkVariantRef[] = [...simulated.values()]
      .filter((row) => !deleteSet.has(row.id))
      .map((row) => ({
        id: row.id,
        productId,
        baseVariantId: row.baseVariantId,
        baseUnitQuantity: row.baseUnitQuantity,
      }));
    const createdRefs: PackLinkVariantRef[] = plannedCreates.map((v, idx) => ({
      id: -(idx + 1),
      productId,
      baseVariantId: v.baseVariantId ?? null,
      baseUnitQuantity: v.baseUnitQuantity ?? 1,
    }));
    const allRefs = [...survivingRefs, ...createdRefs];
    const packCandidates = allRefs.filter(
      (ref) => ref.baseVariantId !== null || ref.baseUnitQuantity !== 1,
    );
    if (packCandidates.length > 0) {
      const packCheck = await validatePackRefs(tx, productId, packCandidates, allRefs);
      if (!packCheck.ok) return packCheck;
    }

    // Also guard against deleting a variant still referenced by a surviving pack variant.
    for (const ref of allRefs) {
      if (ref.baseVariantId !== null && deleteSet.has(ref.baseVariantId)) {
        return err(CATALOG_ERROR_CODES.PACK_LINK_INVALID, {
          code: 'PACK_BASE_NOT_FOUND',
          message: 'Cannot delete a base variant referenced by a pack variant',
          productId,
          variantId: ref.id,
        });
      }
    }

    const nextIsActive = input.isActive ?? existingProduct.isActive;
    const nextTaxCategory =
      input.taxCategory !== undefined ? input.taxCategory : existingProduct.taxCategory;
    const nextName = input.localizedName ?? existingProduct.localizedName;
    const nextDescription = input.localizedDescription ?? existingProduct.localizedDescription;
    const nextLongDescription =
      input.localizedLongDescription ?? existingProduct.localizedLongDescription;

    if (nextIsActive) {
      const activation = checkProductActivation({
        productId,
        slug: nextSlug,
        taxCategory: nextTaxCategory,
        localizedName: nextName,
        localizedDescription: nextDescription,
        localizedLongDescription: nextLongDescription,
        categoryIsActive: categoryResult.data ? categoryResult.data.isActive : null,
        variants: [
          ...[...simulated.values()]
            .filter((row) => !deleteSet.has(row.id))
            .map((row) => ({
              id: row.id,
              isDefault: row.isDefault,
              status: row.isActive ? ('active' as const) : ('inactive' as const),
              localizedLabel: row.localizedLabel,
            })),
          ...plannedCreates.map((v, idx) => ({
            id: -(idx + 1),
            isDefault: v.isDefault ?? false,
            status: (v.isActive ?? true) ? ('active' as const) : ('inactive' as const),
            localizedLabel: v.localizedLabel,
          })),
        ],
      });
      if (!activation.ok) return activation;
    }

    // Run inventory cleanup hook before deleting unactivated draft variants (catches races).
    if (deleteIds.length > 0 && options?.beforeDeleteVariants) {
      try {
        await options.beforeDeleteVariants(tx, deleteIds);
      } catch (error) {
        const historyIds = extractStockHistoryVariantIds(error);
        if (historyIds) {
          return err(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY, { variantIds: historyIds });
        }
        assertInvariant(
          false,
          error instanceof Error ? error.message : 'beforeDeleteVariants failed',
        );
      }
    }

    // ── All checks passed: perform atomic mutations ───────────────────────────
    const productFirstActivatedAt = existingProduct.firstActivatedAt ?? (nextIsActive ? now : null);

    const updatedProductRows = await tx
      .update(products)
      .set({
        localizedName: nextName,
        localizedDescription: nextDescription,
        localizedLongDescription: nextLongDescription,
        slug: nextSlug,
        taxCategory: nextTaxCategory,
        categoryId: nextCategoryId,
        brandId: input.brandId !== undefined ? input.brandId : existingProduct.brandId,
        isActive: nextIsActive,
        firstActivatedAt: productFirstActivatedAt,
        updatedAt: now,
      })
      .where(eq(products.id, productId))
      .returning();
    const updatedProduct = updatedProductRows.at(0);
    assertInvariant(updatedProduct, `Product ${String(productId)} disappeared during update`);

    if (input.tagIds !== undefined) {
      await tx.delete(productTags).where(eq(productTags.productId, productId));
      const uniqueTagIds = [...new Set(input.tagIds)];
      if (uniqueTagIds.length > 0) {
        await tx.insert(productTags).values(uniqueTagIds.map((tagId) => ({ productId, tagId })));
      }
    }

    if (deactivateIds.length > 0) {
      await tx
        .update(productVariants)
        .set({ isActive: false, updatedAt: now })
        .where(inArray(productVariants.id, deactivateIds));
    }

    if (deleteIds.length > 0) {
      await tx.delete(productVariants).where(inArray(productVariants.id, deleteIds));
    }

    for (const planned of plannedUpdates) {
      const v = planned.input;
      const persistedRow = persisted.get(v.id);
      assertInvariant(persistedRow, `Variant ${String(v.id)} disappeared during update`);
      const variantFirstActivatedAt =
        persistedRow.firstActivatedAt ?? (nextIsActive && planned.nextIsActive ? now : null);

      await tx
        .update(productVariants)
        .set({
          sku: planned.nextSku,
          localizedLabel: planned.nextLabel,
          isActive: planned.nextIsActive,
          isDefault: planned.nextIsDefault,
          baseVariantId: planned.nextBaseVariantId,
          baseUnitQuantity: planned.nextBaseUnitQuantity,
          basePrice: v.basePrice !== undefined ? String(v.basePrice) : undefined,
          strikePrice: nullablePrice(v.strikePrice),
          costPrice: nullablePrice(v.costPrice),
          weightGrams: v.weightGrams !== undefined ? v.weightGrams : undefined,
          barcode: v.barcode !== undefined ? v.barcode : undefined,
          sortOrder: v.sortOrder,
          ...(v.mediaSet !== undefined && v.mediaSet !== null ? { mediaSet: v.mediaSet } : {}),
          firstActivatedAt: variantFirstActivatedAt,
          updatedAt: now,
        })
        .where(eq(productVariants.id, v.id));

      if (v.images !== undefined) {
        await tx.delete(variantImages).where(eq(variantImages.variantId, v.id));
        await insertVariantImagesInTx(tx, v.id, v.images);
      }

      if (v.attributes !== undefined) {
        await tx.delete(variantAttributes).where(eq(variantAttributes.variantId, v.id));
        const attrResult = await insertVariantAttributesInTx(tx, v.id, v.attributes);
        if (!attrResult.ok) return attrResult;
      }
    }

    // If the product transitioned to active, stamp `firstActivatedAt` on untouched active variants.
    if (nextIsActive) {
      const untouchedActiveIds = existingVariants
        .filter(
          (row) =>
            row.firstActivatedAt === null &&
            !deleteSet.has(row.id) &&
            (simulated.get(row.id)?.isActive ?? false),
        )
        .map((row) => row.id);
      if (untouchedActiveIds.length > 0) {
        await tx
          .update(productVariants)
          .set({ firstActivatedAt: now, updatedAt: now })
          .where(inArray(productVariants.id, untouchedActiveIds));
      }
    }

    for (let index = 0; index < plannedCreates.length; index++) {
      const variant = plannedCreates[index];
      const variantIsActive = variant.isActive ?? true;
      const insertedVariant = await insertVariantInTx(
        tx,
        productId,
        variant,
        variant.sortOrder ?? existingVariants.length + index,
        nextIsActive && variantIsActive ? now : null,
      );
      if (!insertedVariant.ok) return insertedVariant;
    }

    await refreshSearchForProduct(productId, tx);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product',
      entityId: String(productId),
      action: 'update',
      oldValues: toProductAuditSnapshot(existingProduct),
      newValues: toProductAuditSnapshot(updatedProduct),
      scope: 'products',
      productIds: [productId],
      now,
    });

    return ok({ productId });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function setProductStatus(
  actor: CatalogActor,
  input: { readonly id: number; readonly isActive: boolean },
  options?: ProductCommandOptions,
): Promise<Result<{ productId: number; isActive: boolean }, CatalogErrorCode>> {
  const result = await updateProduct(actor, input.id, { isActive: input.isActive }, options);
  if (!result.ok) return result;
  return ok({ productId: input.id, isActive: input.isActive });
}

export async function duplicateProduct(
  actor: CatalogActor,
  id: number,
  options?: ProductCommandOptions,
): Promise<Result<{ newId: number }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ newId: number }, CatalogErrorCode>> => {
    const existingRows = await tx.select().from(products).where(eq(products.id, id)).limit(1);
    const source = existingRows.at(0);
    if (!source) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'product', id });
    }

    const allVariants = await tx
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, id))
      .orderBy(productVariants.id);

    const copySlug = source.slug ? `${source.slug}-copy-${String(now.getTime())}` : null;
    const insertedSpu = await tx
      .insert(products)
      .values({
        localizedName: {
          en: `${source.localizedName.en} (Copy)`,
          ar: `${source.localizedName.ar ?? ''} (نسخة)`,
        },
        localizedDescription: source.localizedDescription,
        localizedLongDescription: source.localizedLongDescription,
        slug: copySlug,
        taxCategory: source.taxCategory,
        categoryId: source.categoryId,
        brandId: source.brandId,
        isActive: false,
        firstActivatedAt: null,
      })
      .returning();
    const newSpu = insertedSpu.at(0);
    assertInvariant(newSpu, 'Failed to duplicate product');

    const variantIdMap = new Map<number, number>();
    const baseVariants = allVariants.filter((v) => v.baseVariantId === null);
    const packVariants = allVariants.filter((v) => v.baseVariantId !== null);

    for (const variant of [...baseVariants, ...packVariants]) {
      const remappedBaseId =
        variant.baseVariantId === null ? null : (variantIdMap.get(variant.baseVariantId) ?? null);
      const insertedVar = await tx
        .insert(productVariants)
        .values({
          productId: newSpu.id,
          sku: `${variant.sku}-COPY-${String(now.getTime())}`,
          variantKey: variant.variantKey,
          localizedLabel: variant.localizedLabel,
          isDefault: variant.isDefault,
          isActive: variant.isActive,
          baseVariantId: remappedBaseId,
          baseUnitQuantity: remappedBaseId === null ? 1 : variant.baseUnitQuantity,
          basePrice: variant.basePrice,
          strikePrice: variant.strikePrice,
          costPrice: variant.costPrice,
          weightGrams: variant.weightGrams,
          barcode: variant.barcode,
          mediaSet: variant.mediaSet,
          sortOrder: variant.sortOrder,
          firstActivatedAt: null,
        })
        .returning({ id: productVariants.id });
      const newVar = insertedVar.at(0);
      assertInvariant(newVar, 'Failed to duplicate variant');
      variantIdMap.set(variant.id, newVar.id);

      const images = await tx
        .select()
        .from(variantImages)
        .where(eq(variantImages.variantId, variant.id));
      await insertVariantImagesInTx(
        tx,
        newVar.id,
        images.map((img) => ({
          url: img.url,
          alt: img.alt ?? undefined,
          displayOrder: img.displayOrder,
        })),
      );
    }

    await refreshSearchForProduct(newSpu.id, tx);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product',
      entityId: String(id),
      action: 'duplicate',
      newValues: { sourceProductId: id, newProductId: newSpu.id },
      scope: 'products',
      productIds: [newSpu.id],
      now,
    });

    return ok({ newId: newSpu.id });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function bulkActivateProducts(
  actor: CatalogActor,
  ids: readonly number[],
  options?: ProductCommandOptions,
): Promise<Result<{ count: number; productIds: number[] }, CatalogErrorCode>> {
  const uniqueIds = [...new Set(ids)].sort((a, b) => a - b);
  if (uniqueIds.length === 0) return ok({ count: 0, productIds: [] });

  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ count: number; productIds: number[] }, CatalogErrorCode>> => {
    const productRows = await tx
      .select()
      .from(products)
      .where(inArray(products.id, uniqueIds))
      .orderBy(products.id)
      .for('update');
    if (productRows.length !== uniqueIds.length) {
      const found = new Set(productRows.map((row) => row.id));
      const missingId = uniqueIds.find((id) => !found.has(id));
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'product', id: missingId });
    }

    const variantRows = await tx
      .select()
      .from(productVariants)
      .where(inArray(productVariants.productId, uniqueIds))
      .orderBy(productVariants.id)
      .for('update');

    const categoryIds = [
      ...new Set(
        productRows.map((row) => row.categoryId).filter((id): id is number => id !== null),
      ),
    ];
    const categoryRows =
      categoryIds.length > 0
        ? await tx.select().from(categories).where(inArray(categories.id, categoryIds))
        : [];
    const categoryActiveById = new Map<number, boolean>(
      categoryRows.map((row) => [row.id, row.isActive]),
    );

    const variantsByProduct = new Map<number, VariantRow[]>();
    for (const variant of variantRows) {
      const list = variantsByProduct.get(variant.productId) ?? [];
      list.push(variant);
      variantsByProduct.set(variant.productId, list);
    }

    for (const product of productRows) {
      const productVarList = variantsByProduct.get(product.id) ?? [];
      const activation = checkProductActivation({
        productId: product.id,
        slug: product.slug,
        taxCategory: product.taxCategory,
        localizedName: product.localizedName,
        localizedDescription: product.localizedDescription,
        localizedLongDescription: product.localizedLongDescription,
        categoryIsActive:
          product.categoryId !== null ? (categoryActiveById.get(product.categoryId) ?? null) : null,
        variants: productVarList.map((v) => ({
          id: v.id,
          isDefault: v.isDefault,
          status: v.isActive ? 'active' : 'inactive',
          localizedLabel: v.localizedLabel,
        })),
      });
      if (!activation.ok) return activation;
    }

    for (const product of productRows) {
      await tx
        .update(products)
        .set({
          isActive: true,
          firstActivatedAt: product.firstActivatedAt ?? now,
          updatedAt: now,
        })
        .where(eq(products.id, product.id));

      const toStamp = (variantsByProduct.get(product.id) ?? [])
        .filter((v) => v.isActive && v.firstActivatedAt === null)
        .map((v) => v.id);
      if (toStamp.length > 0) {
        await tx
          .update(productVariants)
          .set({ firstActivatedAt: now, updatedAt: now })
          .where(inArray(productVariants.id, toStamp));
      }
    }

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product',
      entityId: uniqueIds.length === 1 ? String(uniqueIds.at(0)) : 'multiple',
      action: 'bulk_activate',
      newValues: { ids: uniqueIds },
      scope: 'products',
      productIds: uniqueIds,
      now,
    });

    return ok({ count: uniqueIds.length, productIds: uniqueIds });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function bulkDeactivateProducts(
  actor: CatalogActor,
  ids: readonly number[],
  options?: ProductCommandOptions,
): Promise<Result<{ count: number; productIds: number[] }, CatalogErrorCode>> {
  const uniqueIds = [...new Set(ids)].sort((a, b) => a - b);
  if (uniqueIds.length === 0) return ok({ count: 0, productIds: [] });

  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ count: number; productIds: number[] }, CatalogErrorCode>> => {
    const productRows = await tx
      .select({ id: products.id })
      .from(products)
      .where(inArray(products.id, uniqueIds))
      .orderBy(products.id)
      .for('update');
    if (productRows.length !== uniqueIds.length) {
      const found = new Set(productRows.map((row) => row.id));
      const missingId = uniqueIds.find((id) => !found.has(id));
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'product', id: missingId });
    }

    await tx
      .update(products)
      .set({ isActive: false, updatedAt: now })
      .where(inArray(products.id, uniqueIds));

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product',
      entityId: uniqueIds.length === 1 ? String(uniqueIds.at(0)) : 'multiple',
      action: 'bulk_deactivate',
      newValues: { ids: uniqueIds },
      scope: 'products',
      productIds: uniqueIds,
      now,
    });

    return ok({ count: uniqueIds.length, productIds: uniqueIds });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function bulkDeleteProducts(
  actor: CatalogActor,
  ids: readonly number[],
  options?: ProductCommandOptions,
): Promise<Result<{ count: number; productIds: number[] }, CatalogErrorCode>> {
  const uniqueIds = [...new Set(ids)].sort((a, b) => a - b);
  if (uniqueIds.length === 0) return ok({ count: 0, productIds: [] });

  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ count: number; productIds: number[] }, CatalogErrorCode>> => {
    const productRows = await tx
      .select()
      .from(products)
      .where(inArray(products.id, uniqueIds))
      .orderBy(products.id)
      .for('update');
    if (productRows.length !== uniqueIds.length) {
      const found = new Set(productRows.map((row) => row.id));
      const missingId = uniqueIds.find((id) => !found.has(id));
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'product', id: missingId });
    }

    const activatedProductIds = productRows
      .filter((row) => row.firstActivatedAt !== null)
      .map((row) => row.id);
    if (activatedProductIds.length > 0) {
      return err(CATALOG_ERROR_CODES.CANNOT_DELETE_ACTIVATED, {
        entity: 'product',
        id: activatedProductIds.at(0),
        ids: activatedProductIds,
      });
    }

    const variantRows = await tx
      .select({ id: productVariants.id, firstActivatedAt: productVariants.firstActivatedAt })
      .from(productVariants)
      .where(inArray(productVariants.productId, uniqueIds))
      .orderBy(productVariants.id)
      .for('update');

    const activatedVariantIds = variantRows
      .filter((row) => row.firstActivatedAt !== null)
      .map((row) => row.id);
    if (activatedVariantIds.length > 0) {
      return err(CATALOG_ERROR_CODES.CANNOT_DELETE_ACTIVATED, {
        entity: 'variant',
        id: activatedVariantIds.at(0),
        ids: activatedVariantIds,
      });
    }

    const variantIds = variantRows.map((row) => row.id);
    const historyVariantIds = variantIds.filter((variantId) =>
      hasStockHistoryForVariant(variantId, options),
    );
    if (historyVariantIds.length > 0 || (variantIds.length === 0 && options?.hasStockHistory)) {
      return err(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY, { variantIds: historyVariantIds });
    }

    if (variantIds.length > 0 && options?.beforeDeleteVariants) {
      try {
        await options.beforeDeleteVariants(tx, variantIds);
      } catch (error) {
        const extracted = extractStockHistoryVariantIds(error);
        if (extracted) {
          return err(CATALOG_ERROR_CODES.HAS_STOCK_HISTORY, { variantIds: extracted });
        }
        assertInvariant(
          false,
          error instanceof Error ? error.message : 'beforeDeleteVariants failed',
        );
      }
    }

    await tx.delete(products).where(inArray(products.id, uniqueIds));

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product',
      entityId: uniqueIds.length === 1 ? String(uniqueIds.at(0)) : 'multiple',
      action: uniqueIds.length === 1 ? 'delete' : 'bulk_delete',
      oldValues: {
        ids: uniqueIds,
        snapshots: productRows.map(toProductAuditSnapshot),
      },
      scope: 'products',
      productIds: uniqueIds,
      now,
    });

    return ok({ count: uniqueIds.length, productIds: uniqueIds });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function deleteProduct(
  actor: CatalogActor,
  id: number,
  options?: ProductCommandOptions,
): Promise<Result<{ productId: number }, CatalogErrorCode>> {
  const result = await bulkDeleteProducts(actor, [id], options);
  if (!result.ok) return result;
  return ok({ productId: id });
}
