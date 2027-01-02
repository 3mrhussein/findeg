import { eq } from 'drizzle-orm';
import {
  attributes as attributeTable,
  categories,
  products,
  productVariants,
  variantAttributes,
  variantImages,
} from '@findeg/db/schema/catalog';
import { assertInvariant, err, ok, type Result } from '@findeg/domain-errors';
import { withCatalogTransaction, type CatalogTransaction } from '../../../../helpers/database';
import { translationMapBy } from '../../../catalog-locale';
import { Sku as skuHelper } from '../../../catalog-sku';
import { generateVariantMatrix } from '../../../catalog-variant-dimension';
import { VariantKey } from '../../../catalog-variant-key';
import { recordCatalogMutation, type CatalogActor } from '../../../events';
import { refreshSearchForProduct } from '../../../search';
import { CATALOG_ERROR_CODES } from '../../constants';
import type {
  CatalogCommandOptions,
  CatalogErrorCode,
  GenerateVariantsCommandInput,
  UpsertVariantImagesCommandInput,
} from '../../types';
import {
  checkProductActivation,
  commandNow,
  insertVariantAttributesInTx,
  insertVariantImagesInTx,
  normalizeSku,
} from '../shared';

export async function deactivateVariant(
  actor: CatalogActor,
  variantId: number,
  options?: CatalogCommandOptions,
): Promise<Result<{ variantId: number; productId: number }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ variantId: number; productId: number }, CatalogErrorCode>> => {
    // Resolve productId without locking, then lock product FIRST and variants ordered by id
    // to match `updateProduct` lock ordering and prevent deadlocks.
    const lookupRows = await tx
      .select({ productId: productVariants.productId })
      .from(productVariants)
      .where(eq(productVariants.id, variantId))
      .limit(1);
    const lookup = lookupRows.at(0);
    if (!lookup) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'variant', id: variantId });
    }

    const productRows = await tx
      .select()
      .from(products)
      .where(eq(products.id, lookup.productId))
      .for('update');
    const product = productRows.at(0);
    assertInvariant(
      product,
      `Product ${String(lookup.productId)} missing for variant ${String(variantId)}`,
    );

    const siblings = await tx
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, product.id))
      .orderBy(productVariants.id)
      .for('update');
    const target = siblings.find((v) => v.id === variantId);
    if (!target) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'variant', id: variantId });
    }

    if (product.isActive) {
      const categoryRows =
        product.categoryId !== null
          ? await tx
              .select({ isActive: categories.isActive })
              .from(categories)
              .where(eq(categories.id, product.categoryId))
              .limit(1)
          : [];
      const activation = checkProductActivation({
        productId: product.id,
        slug: product.slug,
        taxCategory: product.taxCategory,
        localizedName: product.localizedName,
        localizedDescription: product.localizedDescription,
        localizedLongDescription: product.localizedLongDescription,
        categoryIsActive: categoryRows.at(0)?.isActive ?? null,
        variants: siblings.map((v) => ({
          id: v.id,
          isDefault: v.isDefault,
          status: v.id === variantId ? 'inactive' : v.isActive ? 'active' : 'inactive',
          localizedLabel: v.localizedLabel,
        })),
      });
      if (!activation.ok) return activation;
    }

    await tx
      .update(productVariants)
      .set({ isActive: false, updatedAt: now })
      .where(eq(productVariants.id, variantId));

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product_variant',
      entityId: String(variantId),
      action: 'deactivate',
      oldValues: { isActive: target.isActive },
      newValues: { isActive: false },
      scope: 'products',
      productIds: [product.id],
      now,
    });

    return ok({ variantId, productId: product.id });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function generateVariants(
  actor: CatalogActor,
  input: GenerateVariantsCommandInput,
  options?: CatalogCommandOptions,
): Promise<Result<{ variantIds: number[] }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ variantIds: number[] }, CatalogErrorCode>> => {
    const productRows = await tx
      .select()
      .from(products)
      .where(eq(products.id, input.productId))
      .for('update');
    const product = productRows.at(0);
    if (!product) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'product', id: input.productId });
    }

    const combinations = generateVariantMatrix([...input.dimensions]);
    const defaults = input.defaults;
    const variantIds: number[] = [];

    for (let index = 0; index < combinations.length; index++) {
      const combination = combinations[index];
      const attrs = Object.entries(combination).map(([attributeKey, value]) => ({
        attributeKey,
        value,
      }));
      const variantKey = VariantKey.build(
        attrs.map(({ attributeKey, value }) => ({ key: attributeKey, value })),
      ).toString();
      const suggestedSku = skuHelper.suggestVariantSku(
        defaults.sku ?? 'SKU',
        attrs.map(({ value }) => value),
      );
      const isActive = defaults.isActive ?? true;
      const inserted = await tx
        .insert(productVariants)
        .values({
          productId: input.productId,
          sku: normalizeSku(defaults.sku ?? suggestedSku),
          variantKey,
          localizedLabel: defaults.localizedLabel ?? translationMapBy(() => ''),
          sortOrder: index,
          isDefault:
            index === 0 && defaults.isDefault === undefined ? true : (defaults.isDefault ?? false),
          isActive,
          basePrice: String(defaults.basePrice ?? 0),
          strikePrice: defaults.strikePrice != null ? String(defaults.strikePrice) : null,
          costPrice: defaults.costPrice != null ? String(defaults.costPrice) : null,
          weightGrams: defaults.weightGrams ?? null,
          barcode: defaults.barcode ?? null,
          firstActivatedAt: product.isActive && isActive ? now : null,
        })
        .returning({ id: productVariants.id });
      const created = inserted.at(0);
      assertInvariant(created, 'Failed to insert generated variant');
      variantIds.push(created.id);
      const attrResult = await insertVariantAttributesInTx(tx, created.id, attrs);
      if (!attrResult.ok) return attrResult;
    }

    await refreshSearchForProduct(input.productId, tx);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product',
      entityId: String(input.productId),
      action: 'generate_variants',
      newValues: { count: variantIds.length, variantIds },
      scope: 'products',
      productIds: [input.productId],
      now,
    });

    return ok({ variantIds });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function rebuildVariantKeys(
  actor: CatalogActor,
  productId: number,
  options?: CatalogCommandOptions,
): Promise<Result<{ updatedCount: number }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ updatedCount: number }, CatalogErrorCode>> => {
    const productRows = await tx
      .select({ id: products.id })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (!productRows.at(0)) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'product', id: productId });
    }

    const rows = await tx
      .select({
        variantId: productVariants.id,
        key: attributeTable.key,
        valueText: variantAttributes.valueText,
      })
      .from(productVariants)
      .innerJoin(variantAttributes, eq(variantAttributes.variantId, productVariants.id))
      .innerJoin(attributeTable, eq(variantAttributes.attributeId, attributeTable.id))
      .where(eq(productVariants.productId, productId));

    const grouped = new Map<number, Array<{ key: string; valueText: string | null }>>();
    for (const row of rows) {
      const list = grouped.get(row.variantId) ?? [];
      list.push({ key: row.key, valueText: row.valueText });
      grouped.set(row.variantId, list);
    }

    for (const [variantId, attrs] of grouped.entries()) {
      const variantKey = VariantKey.build(
        attrs.map((attr) => ({ key: attr.key, value: attr.valueText ?? '' })),
      ).toString();
      await tx
        .update(productVariants)
        .set({ variantKey, updatedAt: now })
        .where(eq(productVariants.id, variantId));
    }

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product',
      entityId: String(productId),
      action: 'rebuild_variant_keys',
      newValues: { updatedCount: grouped.size },
      scope: 'products',
      productIds: [productId],
      now,
    });

    return ok({ updatedCount: grouped.size });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}

export async function upsertVariantImages(
  actor: CatalogActor,
  input: UpsertVariantImagesCommandInput,
  options?: CatalogCommandOptions,
): Promise<Result<{ variantId: number; productId: number }, CatalogErrorCode>> {
  const now = commandNow(options?.now);
  const run = async (
    tx: CatalogTransaction,
  ): Promise<Result<{ variantId: number; productId: number }, CatalogErrorCode>> => {
    const varRows = await tx
      .select({ id: productVariants.id, productId: productVariants.productId })
      .from(productVariants)
      .where(eq(productVariants.id, input.variantId))
      .for('update');
    const variant = varRows.at(0);
    if (!variant) {
      return err(CATALOG_ERROR_CODES.NOT_FOUND, { entity: 'variant', id: input.variantId });
    }

    await tx.delete(variantImages).where(eq(variantImages.variantId, input.variantId));
    await insertVariantImagesInTx(tx, input.variantId, input.images);

    await recordCatalogMutation(tx, {
      actor,
      entityType: 'product_variant',
      entityId: String(input.variantId),
      action: 'upsert_images',
      newValues: { imageCount: input.images.length },
      scope: 'products',
      productIds: [variant.productId],
      now,
    });

    return ok({ variantId: input.variantId, productId: variant.productId });
  };

  return options?.executor
    ? withCatalogTransaction(options.executor, run)
    : withCatalogTransaction(run);
}
