import { checkCompareAtPrice, moneyFromDecimal, type Locale } from '@findeg/domain';
import { eq, inArray } from 'drizzle-orm';
import {
  attributes as attributeTable,
  products,
  productTags,
  productVariants,
  variantAttributes,
  variantImages,
} from '@findeg/db/schema/catalog';
import {
  resolveCatalogExecutor,
  withCatalogTransaction,
  type BeforeDeleteVariants,
  type CatalogExecutor,
  type CatalogTransaction,
} from '../../../../helpers/database';

type ProductInsert = typeof products.$inferInsert;
type ProductVariantInsert = typeof productVariants.$inferInsert;
type LocalizedRecord = Record<string, string>;

export interface InsertProductVariantImageInput {
  url: string;
  alt?: string;
  displayOrder: number;
}

export interface InsertProductVariantAttributeInput {
  attributeKey: string;
  value: string;
}

export interface InsertProductVariantInput {
  sku: string;
  localizedLabel: { en: string; ar: string };
  isDefault: boolean;
  isActive: boolean;
  basePrice: number;
  strikePrice?: number | null;
  costPrice?: number | null;
  weightGrams?: number | null;
  barcode?: string | null;
  mediaSet?: ProductVariantInsert['mediaSet'];
  images: InsertProductVariantImageInput[];
  attributes: InsertProductVariantAttributeInput[];
}

export interface CreateProductWithVariantsDbInput {
  localizedName: NonNullable<ProductInsert['localizedName']>;
  localizedDescription?: ProductInsert['localizedDescription'];
  localizedLongDescription?: ProductInsert['localizedLongDescription'];
  slug?: string | null;
  categoryId?: number | null;
  brandId?: number | null;
  tagIds: number[];
  isActive: boolean;
  pricingMode: 'shared' | 'per-variant';
  sharedBasePrice?: number;
  sharedStrikePrice?: number | null;
  sharedCostPrice?: number | null;
  variants: Array<InsertProductVariantInput & { sortOrder?: number }>;
}

interface UpdateVariantMutationInput {
  id: number;
  sku?: string;
  localizedLabel?: LocalizedRecord;
  sortOrder?: number;
  isDefault?: boolean;
  isActive?: boolean;
  basePrice?: number;
  strikePrice?: number | null;
  costPrice?: number | null;
  weightGrams?: number | null;
  barcode?: string | null;
  mediaSet?: ProductVariantInsert['mediaSet'];
  images?: InsertProductVariantImageInput[];
  attributes?: InsertProductVariantAttributeInput[];
}

export interface UpdateProductWithVariantsDbInput {
  localizedName?: LocalizedRecord;
  localizedDescription?: LocalizedRecord;
  localizedLongDescription?: LocalizedRecord;
  slug?: string | null;
  categoryId?: number | null;
  brandId?: number | null;
  tagIds?: number[];
  isActive?: boolean;
  variants?: Array<
    UpdateVariantMutationInput | (InsertProductVariantInput & { sortOrder?: number })
  >;
  variantsToDelete?: number[];
  variantsToDeactivate?: number[];
}

function nullablePrice(value: number | null | undefined): string | null | undefined {
  return value == null ? value : String(value);
}

export async function insertProductVariantInTx(
  tx: CatalogTransaction,
  productId: number,
  variant: InsertProductVariantInput,
  displayOrder: number,
): Promise<number> {
  const insertedRows = await tx
    .insert(productVariants)
    .values({
      productId,
      sku: variant.sku.toUpperCase(),
      variantKey:
        variant.attributes
          .slice()
          .sort((a, b) => a.attributeKey.localeCompare(b.attributeKey))
          .map((a) => a.value.toLowerCase())
          .join('-') || 'default',
      localizedLabel: variant.localizedLabel,
      sortOrder: displayOrder,
      isDefault: variant.isDefault || false,
      mediaSet: variant.mediaSet,
      isActive: variant.isActive,
      basePrice: String(variant.basePrice),
      strikePrice: variant.strikePrice != null ? String(variant.strikePrice) : null,
      costPrice: variant.costPrice != null ? String(variant.costPrice) : null,
      weightGrams: variant.weightGrams ?? null,
      barcode: variant.barcode ?? null,
    })
    .returning({ id: productVariants.id });

  const row = insertedRows.at(0);
  if (!row) throw new Error('Failed to insert product variant');
  const variantId = row.id;

  if (variant.images.length) {
    await tx.insert(variantImages).values(
      variant.images.map((image) => ({
        variantId,
        url: image.url,
        alt: image.alt ?? null,
        displayOrder: image.displayOrder,
      })),
    );
  }

  for (const attribute of variant.attributes) {
    const defRows = await tx
      .select({ id: attributeTable.id })
      .from(attributeTable)
      .where(eq(attributeTable.key, attribute.attributeKey))
      .limit(1);
    const attributeDefinition = defRows.at(0);
    if (attributeDefinition) {
      await tx.insert(variantAttributes).values({
        variantId,
        attributeId: attributeDefinition.id,
        valueText: attribute.value,
      });
    }
  }

  return variantId;
}

export async function createProductWithVariantsInDb(
  input: CreateProductWithVariantsDbInput,
  executor?: CatalogExecutor,
): Promise<number> {
  const run = async (tx: CatalogTransaction) => {
    const inserted = await tx
      .insert(products)
      .values({
        localizedName: input.localizedName,
        localizedDescription: input.localizedDescription ?? { en: '' },
        localizedLongDescription: input.localizedLongDescription ?? { en: '' },
        slug: input.slug ?? null,
        categoryId: input.categoryId ?? null,
        brandId: input.brandId ?? null,
        isActive: input.isActive,
      })
      .returning({ id: products.id });

    const newProduct = inserted.at(0);
    if (!newProduct) throw new Error('Failed to create product');
    const productId = newProduct.id;

    if (input.tagIds.length) {
      await tx.insert(productTags).values(input.tagIds.map((tagId) => ({ productId, tagId })));
    }

    const variants =
      input.pricingMode === 'shared'
        ? input.variants.map((variant) => ({
            ...variant,
            basePrice: input.sharedBasePrice ?? variant.basePrice,
            strikePrice: input.sharedStrikePrice ?? variant.strikePrice ?? null,
            costPrice: input.sharedCostPrice ?? variant.costPrice ?? null,
          }))
        : input.variants;

    for (let index = 0; index < variants.length; index++) {
      await insertProductVariantInTx(tx, productId, variants[index], index);
    }

    return productId;
  };

  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function updateProductWithVariantsInDb(
  productId: number,
  input: UpdateProductWithVariantsDbInput,
  beforeDeleteVariants: BeforeDeleteVariants,
  executor?: CatalogExecutor,
): Promise<void> {
  const run = async (tx: CatalogTransaction) => {
    const spuUpdate: Record<string, unknown> = {};
    if (input.localizedName !== undefined) spuUpdate.localizedName = input.localizedName;
    if (input.localizedDescription !== undefined) {
      spuUpdate.localizedDescription = input.localizedDescription;
    }
    if (input.localizedLongDescription !== undefined) {
      spuUpdate.localizedLongDescription = input.localizedLongDescription;
    }
    if (input.slug !== undefined) spuUpdate.slug = input.slug;
    if (input.categoryId !== undefined) spuUpdate.categoryId = input.categoryId;
    if (input.brandId !== undefined) spuUpdate.brandId = input.brandId;
    if (input.isActive !== undefined) spuUpdate.isActive = input.isActive;

    if (Object.keys(spuUpdate).length > 0) {
      await tx.update(products).set(spuUpdate).where(eq(products.id, productId));
    }

    if (input.tagIds !== undefined) {
      await tx.delete(productTags).where(eq(productTags.productId, productId));
      if (input.tagIds.length) {
        await tx.insert(productTags).values(input.tagIds.map((tagId) => ({ productId, tagId })));
      }
    }

    if (input.variantsToDeactivate?.length) {
      await tx
        .update(productVariants)
        .set({ isActive: false })
        .where(inArray(productVariants.id, input.variantsToDeactivate));
    }

    if (input.variantsToDelete?.length) {
      await beforeDeleteVariants(tx, input.variantsToDelete);
      await tx.delete(productVariants).where(inArray(productVariants.id, input.variantsToDelete));
    }

    const priceUpdateIds = (input.variants ?? []).flatMap((variant) =>
      'id' in variant && (variant.basePrice !== undefined || variant.strikePrice !== undefined)
        ? [variant.id]
        : [],
    );
    const priceRows = priceUpdateIds.length
      ? await tx
          .select()
          .from(productVariants)
          .where(inArray(productVariants.id, priceUpdateIds))
          .orderBy(productVariants.id)
          .for('update')
      : [];
    const persistedPrices = new Map(priceRows.map((row) => [row.id, row]));

    for (const variant of input.variants ?? []) {
      if ('id' in variant) {
        const current = persistedPrices.get(variant.id);
        if (current) {
          const basePrice =
            variant.basePrice === undefined ? current.basePrice : variant.basePrice.toFixed(2);
          const strikePrice =
            variant.strikePrice === undefined
              ? current.strikePrice
              : variant.strikePrice === null
                ? null
                : variant.strikePrice.toFixed(2);
          checkCompareAtPrice(
            moneyFromDecimal(basePrice),
            strikePrice === null ? null : moneyFromDecimal(strikePrice),
          );
          persistedPrices.set(variant.id, {
            ...current,
            basePrice,
            strikePrice,
          });
        }
        await tx
          .update(productVariants)
          .set({
            sku: variant.sku,
            localizedLabel: variant.localizedLabel,
            isActive: variant.isActive,
            isDefault: variant.isDefault,
            mediaSet: variant.mediaSet,
            basePrice: variant.basePrice !== undefined ? String(variant.basePrice) : undefined,
            strikePrice: nullablePrice(variant.strikePrice),
            costPrice: nullablePrice(variant.costPrice),
            weightGrams: variant.weightGrams ?? null,
            barcode: variant.barcode ?? null,
            sortOrder: variant.sortOrder,
          })
          .where(eq(productVariants.id, variant.id));

        if (variant.images !== undefined) {
          await tx.delete(variantImages).where(eq(variantImages.variantId, variant.id));
          if (variant.images.length) {
            await tx.insert(variantImages).values(
              variant.images.map((image) => ({
                variantId: variant.id,
                url: image.url,
                alt: image.alt ?? null,
                displayOrder: image.displayOrder,
              })),
            );
          }
        }
      } else {
        await insertProductVariantInTx(tx, productId, variant, variant.sortOrder ?? 0);
      }
    }
  };

  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function duplicateProductWithVariants(
  id: number,
  executor?: CatalogExecutor,
): Promise<{ newId: number }> {
  const exec = await resolveCatalogExecutor(executor);
  const existing = await exec.select().from(products).where(eq(products.id, id)).limit(1);
  const product = existing.at(0);
  if (!product) {
    throw new Error(`Product ${String(id)} not found`);
  }

  const allVariants = await exec
    .select()
    .from(productVariants)
    .where(eq(productVariants.productId, id));

  const run = async (tx: CatalogTransaction) => {
    const localizedName = product.localizedName;
    const spuRows = await tx
      .insert(products)
      .values({
        localizedName: {
          en: `${localizedName.en} (Copy)`,
          ar: `${localizedName.ar ?? ''} (نسخة)`,
        } satisfies Record<Locale, string | undefined>,
        localizedDescription: product.localizedDescription,
        localizedLongDescription: product.localizedLongDescription,
        slug: `${product.slug ?? ''}-copy`,
        categoryId: product.categoryId,
        brandId: product.brandId,
        isActive: false,
      })
      .returning({ id: products.id });

    const newSpu = spuRows.at(0);
    if (!newSpu) throw new Error('Failed to duplicate product');

    for (const variant of allVariants) {
      const variantRows = await tx
        .insert(productVariants)
        .values({
          productId: newSpu.id,
          sku: `${variant.sku}-copy`,
          variantKey: variant.variantKey,
          localizedLabel: variant.localizedLabel,
          isDefault: variant.isDefault,
          mediaSet: variant.mediaSet,
          isActive: variant.isActive,
          basePrice: variant.basePrice,
          strikePrice: variant.strikePrice,
          costPrice: variant.costPrice,
          weightGrams: variant.weightGrams,
          barcode: variant.barcode,
          sortOrder: variant.sortOrder,
        })
        .returning({ id: productVariants.id });

      const newVariant = variantRows.at(0);
      if (!newVariant) throw new Error('Failed to duplicate variant');

      const images = await tx
        .select()
        .from(variantImages)
        .where(eq(variantImages.variantId, variant.id));
      if (images.length) {
        await tx.insert(variantImages).values(
          images.map((image) => ({
            variantId: newVariant.id,
            url: image.url,
            alt: image.alt,
            displayOrder: image.displayOrder,
          })),
        );
      }
    }

    return { newId: newSpu.id };
  };

  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}

export async function bulkActivateProducts(
  ids: number[],
  executor?: CatalogExecutor,
): Promise<void> {
  if (ids.length === 0) return;
  const exec = await resolveCatalogExecutor(executor);
  await exec.update(products).set({ isActive: true }).where(inArray(products.id, ids));
}

export async function bulkDeactivateProducts(
  ids: number[],
  executor?: CatalogExecutor,
): Promise<void> {
  if (ids.length === 0) return;
  const exec = await resolveCatalogExecutor(executor);
  await exec.update(products).set({ isActive: false }).where(inArray(products.id, ids));
}

export async function bulkDeleteProducts(
  ids: number[],
  beforeDeleteVariants: BeforeDeleteVariants,
  executor?: CatalogExecutor,
): Promise<void> {
  if (ids.length === 0) return;
  const run = async (tx: CatalogTransaction) => {
    const variantRows = await tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(inArray(productVariants.productId, ids));
    const variantIds = variantRows.map((row) => row.id);
    if (variantIds.length > 0) {
      await beforeDeleteVariants(tx, variantIds);
    }
    await tx.delete(products).where(inArray(products.id, ids));
  };
  return executor ? withCatalogTransaction(executor, run) : withCatalogTransaction(run);
}
