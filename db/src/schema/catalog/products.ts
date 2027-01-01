/**
 * Product Database Schema (SPU Layer)
 *
 * Products are now Standard Product Units (SPUs) — the conceptual item.
 * Purchasable details (price, stock, images) live on product_variants (SKUs).
 */

import { serial, text, integer, jsonb, boolean, timestamp, check } from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { TAX_CATEGORIES } from '@findeg/domain';
import { catalogSchema } from '../schemas';
import { inList } from '../sql-values';
import { categories } from './categories';
import { brands } from './brands';
import { productTags } from './tags';
import { productVariants } from './product-variants';
import { TranslationMap } from '../../types';

/**
 * Products Table (SPU)
 *
 * Stores the conceptual product — brand, category, localized content, flags.
 * All pricing, inventory, and images are on product_variants.
 */
export const products = catalogSchema.table(
  'products',
  {
    id: serial('id').primaryKey(),

    // ─── Localized Content ──────────────────────────────────────────────

    slug: text('slug').unique(),
    localizedName: jsonb('localized_name').$type<TranslationMap>().notNull(),
    localizedDescription: jsonb('localized_description').$type<TranslationMap>().notNull(),
    localizedLongDescription: jsonb('localized_long_description').$type<TranslationMap>().notNull(),

    // ─── Tax & Search ───────────────────────────────────────────────────

    taxCategory: text('tax_category'),
    searchName: text('search_name').notNull().default(''),
    searchText: text('search_text').notNull().default(''),

    // ─── Relationships ──────────────────────────────────────────────────

    /** FK to categories — primary navigation category */
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    /** FK to brands */
    brandId: integer('brand_id').references(() => brands.id, { onDelete: 'set null' }),

    // ─── Flags ──────────────────────────────────────────────────────────

    /** Whether this product is visible in the store */
    isActive: boolean('is_active').default(true).notNull(),

    // ─── Timestamps ─────────────────────────────────────────────────────

    firstActivatedAt: timestamp('first_activated_at', { withTimezone: true }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    check(
      'chk_products_tax_category',
      sql`${table.taxCategory} is null or ${table.taxCategory} in (${inList(TAX_CATEGORIES)})`,
    ),
    check(
      'chk_products_active_bilingual',
      sql`not ${table.isActive} or (
        ${table.slug} is not null and btrim(${table.slug}) <> ''
        and ${table.taxCategory} is not null
        and btrim(coalesce(${table.localizedName}->>'en', '')) <> ''
        and btrim(coalesce(${table.localizedName}->>'ar', '')) <> ''
        and btrim(coalesce(${table.localizedDescription}->>'en', '')) <> ''
        and btrim(coalesce(${table.localizedDescription}->>'ar', '')) <> ''
        and ((btrim(coalesce(${table.localizedLongDescription}->>'en', '')) = '') = (btrim(coalesce(${table.localizedLongDescription}->>'ar', '')) = ''))
      )`,
    ),
  ],
);

// ─── Relations ───────────────────────────────────────────────────────────────

/**
 * Product Relations
 */
export const productsRelations = relations(products, ({ one, many }) => ({
  variants: many(productVariants),
  category: one(categories, {
    fields: [products.categoryId],
    references: [categories.id],
  }),
  brand: one(brands, {
    fields: [products.brandId],
    references: [brands.id],
  }),
  tags: many(productTags),
}));

// ─── Type Exports ────────────────────────────────────────────────────────────

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
