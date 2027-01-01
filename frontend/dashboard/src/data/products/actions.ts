'use server';

import { updateTag } from 'next/cache';
import {
  bulkActivateProducts,
  bulkDeactivateProducts,
  bulkDeleteProducts,
  checkProductSkuAvailable,
  checkProductSlugAvailable,
  createProduct as createCatalogProduct,
  deleteProduct as deleteCatalogProduct,
  generateVariants as generateCatalogVariants,
  getAdminProductForEdit,
  setProductStatus as setCatalogProductStatus,
  updateProduct as updateCatalogProduct,
} from '@findeg/catalog';
import { ok } from '@findeg/domain-errors';
import { PERMISSION_CODES } from '@findeg/identity';
import { deleteUnusedVariantBalances, getVariantIdsWithStockHistory } from '@findeg/inventory';
import { z } from 'zod';
import { defineAction } from '../_shared/define-action';

const TRANSLATION_MAP_SCHEMA = z.object({
  en: z.string(),
  ar: z.string().optional(),
});

const VARIANT_IMAGE_SCHEMA = z.object({
  url: z.string().min(1),
  alt: z.string().optional(),
  displayOrder: z.number().int().min(0),
});

const VARIANT_ATTRIBUTE_SCHEMA = z.object({
  attributeKey: z.string().min(1),
  value: z.string(),
});

const CREATE_VARIANT_SCHEMA = z.object({
  sku: z.string().min(1),
  localizedLabel: z.object({ en: z.string(), ar: z.string().optional() }),
  sortOrder: z.number().int().min(0).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
  baseVariantId: z.number().int().positive().nullable().optional(),
  baseUnitQuantity: z.number().int().min(1).optional(),
  basePrice: z.number().min(0),
  strikePrice: z.number().min(0).nullable().optional(),
  costPrice: z.number().min(0).nullable().optional(),
  weightGrams: z.number().int().min(0).nullable().optional(),
  barcode: z.string().nullable().optional(),
  mediaSet: z.record(z.string(), z.unknown()).nullable().optional(),
  images: z.array(VARIANT_IMAGE_SCHEMA).optional(),
  attributes: z.array(VARIANT_ATTRIBUTE_SCHEMA).optional(),
});

const UPDATE_VARIANT_SCHEMA = z.object({
  id: z.number().int().positive(),
  sku: z.string().min(1).optional(),
  localizedLabel: TRANSLATION_MAP_SCHEMA.optional(),
  sortOrder: z.number().int().min(0).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
  baseVariantId: z.number().int().positive().nullable().optional(),
  baseUnitQuantity: z.number().int().min(1).optional(),
  basePrice: z.number().min(0).optional(),
  strikePrice: z.number().min(0).nullable().optional(),
  costPrice: z.number().min(0).nullable().optional(),
  weightGrams: z.number().int().min(0).nullable().optional(),
  barcode: z.string().nullable().optional(),
  mediaSet: z.record(z.string(), z.unknown()).nullable().optional(),
  images: z.array(VARIANT_IMAGE_SCHEMA).optional(),
  attributes: z.array(VARIANT_ATTRIBUTE_SCHEMA).optional(),
});

const CREATE_PRODUCT_SCHEMA = z.object({
  localizedName: TRANSLATION_MAP_SCHEMA,
  localizedDescription: TRANSLATION_MAP_SCHEMA.optional(),
  localizedLongDescription: TRANSLATION_MAP_SCHEMA.optional(),
  slug: z.string().nullable().optional(),
  taxCategory: z.string().nullable().optional(),
  categoryId: z.number().int().positive().nullable().optional(),
  brandId: z.number().int().positive().nullable().optional(),
  tagIds: z.array(z.number().int().positive()).optional(),
  isActive: z.boolean(),
  pricingMode: z.enum(['shared', 'per-variant']),
  sharedBasePrice: z.number().min(0).optional(),
  sharedStrikePrice: z.number().min(0).nullable().optional(),
  sharedCostPrice: z.number().min(0).nullable().optional(),
  variants: z.array(CREATE_VARIANT_SCHEMA),
});

const UPDATE_PRODUCT_SCHEMA = z.object({
  id: z.number().int().positive(),
  input: z.object({
    localizedName: TRANSLATION_MAP_SCHEMA.optional(),
    localizedDescription: TRANSLATION_MAP_SCHEMA.optional(),
    localizedLongDescription: TRANSLATION_MAP_SCHEMA.optional(),
    slug: z.string().nullable().optional(),
    taxCategory: z.string().nullable().optional(),
    categoryId: z.number().int().positive().nullable().optional(),
    brandId: z.number().int().positive().nullable().optional(),
    tagIds: z.array(z.number().int().positive()).optional(),
    isActive: z.boolean().optional(),
    pricingMode: z.enum(['shared', 'per-variant']).optional(),
    sharedBasePrice: z.number().min(0).optional(),
    sharedStrikePrice: z.number().min(0).nullable().optional(),
    sharedCostPrice: z.number().min(0).nullable().optional(),
    variants: z.array(z.union([UPDATE_VARIANT_SCHEMA, CREATE_VARIANT_SCHEMA])).optional(),
    variantsToDelete: z.array(z.number().int().positive()).optional(),
    variantsToDeactivate: z.array(z.number().int().positive()).optional(),
  }),
});

const PRODUCT_ID_SCHEMA = z.object({
  id: z.number().int().positive(),
});

const BULK_PRODUCT_IDS_SCHEMA = z.object({
  ids: z.array(z.number().int().positive()).min(1),
});

const SET_PRODUCT_STATUS_SCHEMA = z.object({
  id: z.number().int().positive(),
  isActive: z.boolean(),
});

const GENERATE_VARIANTS_SCHEMA = z.object({
  productId: z.number().int().positive(),
  dimensions: z
    .array(
      z.object({
        attributeKey: z.string().min(1),
        label: z.object({ en: z.string(), ar: z.string() }).default({ en: '', ar: '' }),
        isVariantDefining: z.literal(true).default(true),
        options: z.array(z.string()),
      }),
    )
    .default([]),
  defaults: CREATE_VARIANT_SCHEMA.partial().default({}),
});

const CHECK_SKU_SCHEMA = z.object({
  sku: z.string().trim().min(1),
  excludeVariantId: z.number().int().positive().optional(),
});

const CHECK_SLUG_SCHEMA = z.object({
  slug: z.string().trim().min(1),
  excludeProductId: z.number().int().positive().optional(),
});

function invalidateProductCaches() {
  updateTag('products');
  updateTag('inventory');
}

async function resolveStockHistoryForProducts(productIds: readonly number[]) {
  const details = await Promise.all(productIds.map((id) => getAdminProductForEdit(id)));
  const variantIds = details.flatMap((detail) => detail?.variants.map((v) => v.id) ?? []);
  return getVariantIdsWithStockHistory(variantIds);
}

export const createProduct = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_WRITE },
  input: CREATE_PRODUCT_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await createCatalogProduct({ userId: actor.userId }, input);
    if (result.ok) invalidateProductCaches();
    return result;
  },
});

export const updateProduct = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_WRITE },
  input: UPDATE_PRODUCT_SCHEMA,
  handler: async ({ input, actor }) => {
    const variantIdsToCheck = new Set<number>(input.input.variantsToDelete ?? []);
    for (const variant of input.input.variants ?? []) {
      if (
        'id' in variant &&
        (variant.baseVariantId !== undefined || variant.baseUnitQuantity !== undefined)
      ) {
        variantIdsToCheck.add(variant.id);
      }
    }
    const variantIdsWithStockHistory = await getVariantIdsWithStockHistory([...variantIdsToCheck]);
    const result = await updateCatalogProduct({ userId: actor.userId }, input.id, input.input, {
      variantIdsWithStockHistory,
      beforeDeleteVariants: deleteUnusedVariantBalances,
    });
    if (result.ok) invalidateProductCaches();
    return result;
  },
});

export const deleteProduct = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_WRITE },
  input: PRODUCT_ID_SCHEMA,
  handler: async ({ input, actor }) => {
    const variantIdsWithStockHistory = await resolveStockHistoryForProducts([input.id]);
    const result = await deleteCatalogProduct({ userId: actor.userId }, input.id, {
      variantIdsWithStockHistory,
      beforeDeleteVariants: deleteUnusedVariantBalances,
    });
    if (result.ok) invalidateProductCaches();
    return result;
  },
});

export const bulkActivateAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_WRITE },
  input: BULK_PRODUCT_IDS_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await bulkActivateProducts({ userId: actor.userId }, input.ids);
    if (result.ok) invalidateProductCaches();
    return result;
  },
});

export const bulkDeactivateAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_WRITE },
  input: BULK_PRODUCT_IDS_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await bulkDeactivateProducts({ userId: actor.userId }, input.ids);
    if (result.ok) invalidateProductCaches();
    return result;
  },
});

export const bulkDeleteAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_WRITE },
  input: BULK_PRODUCT_IDS_SCHEMA,
  handler: async ({ input, actor }) => {
    const variantIdsWithStockHistory = await resolveStockHistoryForProducts(input.ids);
    const result = await bulkDeleteProducts({ userId: actor.userId }, input.ids, {
      variantIdsWithStockHistory,
      beforeDeleteVariants: deleteUnusedVariantBalances,
    });
    if (result.ok) invalidateProductCaches();
    return result;
  },
});

export const setProductStatus = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_WRITE },
  input: SET_PRODUCT_STATUS_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await setCatalogProductStatus(
      { userId: actor.userId },
      { id: input.id, isActive: input.isActive },
    );
    if (result.ok) invalidateProductCaches();
    return result;
  },
});

export const generateVariants = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_WRITE },
  input: GENERATE_VARIANTS_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await generateCatalogVariants({ userId: actor.userId }, input);
    if (result.ok) invalidateProductCaches();
    return result;
  },
});

export const importProducts = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_WRITE },
  input: z.object({}).optional(),
  handler: async () => {
    updateTag('products');
    return ok({ imported: 0 });
  },
});

export const checkSkuAvailable = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_READ },
  input: CHECK_SKU_SCHEMA,
  handler: async ({ input }) => {
    const available = await checkProductSkuAvailable(input.sku, input.excludeVariantId);
    return ok({ available });
  },
});

export const checkSlugAvailable = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_PRODUCTS_READ },
  input: CHECK_SLUG_SCHEMA,
  handler: async ({ input }) => {
    const available = await checkProductSlugAvailable(input.slug, input.excludeProductId);
    return ok({ available });
  },
});
