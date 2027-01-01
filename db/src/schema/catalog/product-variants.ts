/**
 * Product Variants Database Schema
 *
 * Normalized variant (SKU) tables:
 * - product_variants: Each row = one purchasable SKU
 * - variant_images: SKU-level image gallery
 * - variant_attributes: SKU-level filterable specs (color, tip_size, etc.)
 *
 * Design:
 * - Products are SPUs (conceptual); variants are SKUs (purchasable).
 * - Simple products get one "default" variant row.
 * - Pricing, inventory, and images all attach at the variant level.
 */

import {
  serial,
  text,
  integer,
  decimal,
  numeric,
  boolean,
  timestamp,
  unique,
  uniqueIndex,
  index,
  primaryKey,
  jsonb,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { products } from './products';
import { catalogSchema } from '../schemas';
import { attributes } from './product-attributes';
import { TranslationMap, ResponsiveMediaSet } from './types';

// ─── Product Variants (SKU rows) ────────────────────────────────────────────

/**
 * Product Variants Table (SKU)
 *
 * Stores the actual purchasable unit with its unique SKU, pricing, and key features.
 */
export const productVariants = catalogSchema.table(
  'product_variants',
  {
    id: serial('id').primaryKey(),

    /** Parent SPU */
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),

    /** Unique SKU code for this variant */
    sku: text('sku').notNull().unique(),

    /** Deterministic key within the product (e.g., "blue-0.7") */
    variantKey: text('variant_key').notNull(),

    /** Localized display label (e.g., { en: "Blue 0.7mm", ar: "أزرق ٠.٧مم" }) */
    localizedLabel: jsonb('localized_label').$type<TranslationMap>().default({}).notNull(),

    /** Whether this is the primary variant for the product */
    isDefault: boolean('is_default').default(false).notNull(),

    /** Sort order within the parent product */
    sortOrder: integer('sort_order').default(0).notNull(),

    /** Whether this variant is visible and purchasable */
    isActive: boolean('is_active').default(true).notNull(),

    // ─── Pack / Base Variant Link ───────────────────────────────────────

    /** Base variant in the same product that holds stock for this pack (null for base variants) */
    baseVariantId: integer('base_variant_id'),

    /** Number of base units drawn per unit sold (1 for base variants, >= 2 for packs) */
    baseUnitQuantity: integer('base_unit_quantity').default(1).notNull(),

    // ─── Pricing (B2C sticker price at EA level) ────────────────────────

    /** Base B2C price per EA (sticker price) */
    basePrice: decimal('base_price', { precision: 12, scale: 2 }).notNull(),

    /** Strike-through / was-price for display */
    strikePrice: decimal('strike_price', { precision: 12, scale: 2 }),

    /** Internal cost price (not shown to customer) */
    costPrice: decimal('cost_price', { precision: 12, scale: 2 }),

    // ─── Physical ───────────────────────────────────────────────────────

    /** Weight in grams (for shipping calc) */
    weightGrams: integer('weight_grams'),

    /** EAN/UPC barcode */
    barcode: text('barcode'),

    // ─── Media ──────────────────────────────────────────────────────────

    /** Variant-specific imagery */
    mediaSet: jsonb('media_set').$type<ResponsiveMediaSet>().default({}),

    // ─── Timestamps ─────────────────────────────────────────────────────

    firstActivatedAt: timestamp('first_activated_at', { withTimezone: true }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    /** Supports same-product composite FK for pack -> base variant links */
    unique('uq_variant_product_id_id').on(table.productId, table.id),
    /** Pack base variant must belong to the same product */
    foreignKey({
      name: 'fk_product_variants_base_same_product',
      columns: [table.productId, table.baseVariantId],
      foreignColumns: [table.productId, table.id],
    }).onDelete('restrict'),
    /** Base variants carry qty=1 and no base link; packs carry qty>=2 and a non-self base link */
    check(
      'chk_product_variants_pack',
      sql`((${table.baseVariantId} is null and ${table.baseUnitQuantity} = 1) or (${table.baseVariantId} is not null and ${table.baseUnitQuantity} >= 2)) and (${table.baseVariantId} is null or ${table.baseVariantId} <> ${table.id})`,
    ),
    /** Each variant_key is unique within a product */
    uniqueIndex('uq_variant_product_key').on(table.productId, table.variantKey),
    /** Ensure exactly one default variant per product */
    uniqueIndex('idx_variant_product_default')
      .on(table.productId)
      .where(sql`is_default = true`),
    /** Fast lookup for "all variants of a product" */
    index('idx_variant_product').on(table.productId),
    /** SKU lookup */
    index('idx_variant_sku').on(table.sku),
  ],
);

// ─── Variant Images ──────────────────────────────────────────────────────────

/**
 * Variant Images Table
 */
export const variantImages = catalogSchema.table(
  'variant_images',
  {
    id: serial('id').primaryKey(),
    variantId: integer('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    alt: text('alt'),
    displayOrder: integer('display_order').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('idx_variant_images_variant').on(table.variantId)],
);

// ─── Variant Attributes ──────────────────────────────────────────────────────

/**
 * variant_attributes
 *
 * SKU-level typed attribute values for filtering and school-list matching.
 * E.g., variantId=10 + attribute "ink_color" → value_text = "blue"
 */
export const variantAttributes = catalogSchema.table(
  'variant_attributes',
  {
    variantId: integer('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    attributeId: integer('attribute_id')
      .notNull()
      .references(() => attributes.id, { onDelete: 'cascade' }),

    /** Canonical string / enum value */
    valueText: text('value_text'),
    /** Numeric value for `number` attributes */
    valueNumber: numeric('value_number'),
  },
  (table) => [
    primaryKey({ columns: [table.variantId, table.attributeId] }),
    index('idx_variant_attr_variant').on(table.variantId),
    index('idx_variant_attr_text').on(table.attributeId, table.valueText),
  ],
);

// ─── Relations ───────────────────────────────────────────────────────────────

export const productVariantsRelations = relations(productVariants, ({ one, many }) => ({
  product: one(products, {
    fields: [productVariants.productId],
    references: [products.id],
  }),
  images: many(variantImages),
  attributes: many(variantAttributes),
}));

export const variantImagesRelations = relations(variantImages, ({ one }) => ({
  variant: one(productVariants, {
    fields: [variantImages.variantId],
    references: [productVariants.id],
  }),
}));

export const variantAttributesRelations = relations(variantAttributes, ({ one }) => ({
  variant: one(productVariants, {
    fields: [variantAttributes.variantId],
    references: [productVariants.id],
  }),
  definition: one(attributes, {
    fields: [variantAttributes.attributeId],
    references: [attributes.id],
  }),
}));

// ─── Type Exports ────────────────────────────────────────────────────────────

export type ProductVariant = typeof productVariants.$inferSelect;
export type NewProductVariant = typeof productVariants.$inferInsert;
export type VariantImage = typeof variantImages.$inferSelect;
export type NewVariantImage = typeof variantImages.$inferInsert;
export type VariantAttribute = typeof variantAttributes.$inferSelect;
export type NewVariantAttribute = typeof variantAttributes.$inferInsert;
