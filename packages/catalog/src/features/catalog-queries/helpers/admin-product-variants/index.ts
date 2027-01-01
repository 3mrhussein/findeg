import { and, eq, ne } from 'drizzle-orm';
import {
  attributes as attributeTable,
  products,
  productVariants,
  variantAttributes,
  variantImages,
} from '@findeg/db/schema/catalog';
import {
  resolveCatalogExecutor,
  withCatalogTransaction,
  type CatalogExecutor,
  type CatalogTransaction,
} from '../../../../helpers/database';
import type { InsertProductVariantImageInput } from '../admin-product-writes';

export interface ProductVariantAttributeRow {
  variantId: number;
  key: string;
  valueText: string | null;
}

export interface GeneratedVariantAttributeInput {
  attributeKey: string;
  value: string;
}

export interface GeneratedProductVariantInput {
  sku: string;
  variantKey: string;
  localizedLabel: { en: string; ar: string };
  sortOrder: number;
  isDefault: boolean;
  isActive: boolean;
  basePrice: number;
  strikePrice?: number | null;
  costPrice?: number | null;
  weightGrams?: number | null;
  barcode?: string | null;
  attributes: GeneratedVariantAttributeInput[];
}

export async function checkProductSlugAvailable(
  slug: string,
  excludeProductId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const condition = excludeProductId
    ? and(eq(products.slug, slug), ne(products.id, excludeProductId))
    : eq(products.slug, slug);
  const rows = await exec.select({ id: products.id }).from(products).where(condition).limit(1);
  return rows.length === 0;
}

export async function checkProductVariantSkuAvailable(
  sku: string,
  excludeVariantId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const condition = excludeVariantId
    ? and(eq(productVariants.sku, sku), ne(productVariants.id, excludeVariantId))
    : eq(productVariants.sku, sku);
  const rows = await exec
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(condition)
    .limit(1);
  return rows.length === 0;
}

export async function deactivateProductVariant(
  variantId: number,
  executor?: CatalogExecutor,
): Promise<void> {
  const exec = await resolveCatalogExecutor(executor);
  await exec
    .update(productVariants)
    .set({ isActive: false })
    .where(eq(productVariants.id, variantId));
}

export async function getProductVariantAttributes(
  productId: number,
  executor?: CatalogExecutor,
): Promise<ProductVariantAttributeRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select({
      variantId: productVariants.id,
      key: attributeTable.key,
      valueText: variantAttributes.valueText,
    })
    .from(productVariants)
    .innerJoin(variantAttributes, eq(variantAttributes.variantId, productVariants.id))
    .innerJoin(attributeTable, eq(variantAttributes.attributeId, attributeTable.id))
    .where(eq(productVariants.productId, productId));
}

export async function insertGeneratedProductVariants(
  productId: number,
  variants: GeneratedProductVariantInput[],
  executor?: CatalogExecutor,
): Promise<number[]> {
  const newIds: number[] = [];
  const run = async (tx: CatalogTransaction) => {
    for (const variant of variants) {
      const inserted = await tx
        .insert(productVariants)
        .values({
          productId,
          sku: variant.sku,
          variantKey: variant.variantKey,
          localizedLabel: variant.localizedLabel,
          sortOrder: variant.sortOrder,
          isDefault: variant.isDefault,
          isActive: variant.isActive,
          basePrice: String(variant.basePrice),
          strikePrice: variant.strikePrice ? String(variant.strikePrice) : null,
          costPrice: variant.costPrice ? String(variant.costPrice) : null,
          weightGrams: variant.weightGrams ?? null,
          barcode: variant.barcode ?? null,
        })
        .returning({ id: productVariants.id });

      const row = inserted.at(0);
      if (!row) throw new Error('Failed to insert generated variant');
      newIds.push(row.id);

      for (const attribute of variant.attributes) {
        const defRows = await tx
          .select({ id: attributeTable.id })
          .from(attributeTable)
          .where(eq(attributeTable.key, attribute.attributeKey))
          .limit(1);
        const attributeDefinition = defRows.at(0);
        if (attributeDefinition) {
          await tx.insert(variantAttributes).values({
            variantId: row.id,
            attributeId: attributeDefinition.id,
            valueText: attribute.value,
          });
        }
      }
    }
  };

  if (executor) {
    await withCatalogTransaction(executor, run);
  } else {
    await withCatalogTransaction(run);
  }
  return newIds;
}

export async function updateProductVariantKey(
  variantId: number,
  variantKey: string,
  executor?: CatalogExecutor,
): Promise<void> {
  const exec = await resolveCatalogExecutor(executor);
  await exec.update(productVariants).set({ variantKey }).where(eq(productVariants.id, variantId));
}

export async function upsertProductVariantImages(
  variantId: number,
  images: InsertProductVariantImageInput[],
  executor?: CatalogExecutor,
): Promise<void> {
  const run = async (tx: CatalogTransaction) => {
    await tx.delete(variantImages).where(eq(variantImages.variantId, variantId));
    if (images.length) {
      await tx.insert(variantImages).values(
        images.map((image) => ({
          variantId,
          url: image.url,
          alt: image.alt ?? null,
          displayOrder: image.displayOrder,
        })),
      );
    }
  };
  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}
