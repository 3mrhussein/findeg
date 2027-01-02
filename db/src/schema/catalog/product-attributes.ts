/**
 * Product & Category Attributes Schema
 */

import {
  serial,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
  check,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { ATTRIBUTE_DATA_TYPES } from '@findeg/domain';
import { catalogSchema } from '../schemas';
import { inList } from '../sql-values';
import { categories } from './categories';
import { TranslationMap } from './types';

/**
 * Global Attribute Definitions (e.g., "Color", "Paper Weight", "Material")
 */
export const attributes = catalogSchema.table(
  'attributes',
  {
    id: serial('id').primaryKey(),
    key: text('key').notNull().unique(),
    dataType: text('data_type').notNull(),
    unit: text('unit'),
    localizedLabel: jsonb('localized_label').$type<TranslationMap>().notNull(),
    enumValues: jsonb('enum_values'),
    isFilterable: boolean('is_filterable').default(true).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    check('chk_attributes_data_type', sql`${table.dataType} in (${inList(ATTRIBUTE_DATA_TYPES)})`),
  ],
);

/**
 * Category-scoped attribute bindings. Subcategories inherit parent definitions.
 */
export const categoryAttributes = catalogSchema.table(
  'category_attributes',
  {
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    attributeId: integer('attribute_id')
      .notNull()
      .references(() => attributes.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').default(0).notNull(),
    isRequired: boolean('is_required').default(false).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.categoryId, table.attributeId] }),
    index('idx_category_attributes_attr').on(table.attributeId),
  ],
);

/**
 * Stable option rows for `enum` attributes. Keys are deactivated, never deleted once used.
 */
export const attributeOptions = catalogSchema.table(
  'attribute_options',
  {
    id: serial('id').primaryKey(),
    attributeId: integer('attribute_id')
      .notNull()
      .references(() => attributes.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    localizedLabel: jsonb('localized_label').$type<TranslationMap>().notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
  },
  (table) => [
    uniqueIndex('uq_attribute_options_attr_key').on(table.attributeId, table.key),
    index('idx_attribute_options_attr').on(table.attributeId),
  ],
);

/**
 * Relations
 */
export const attributesRelations = relations(attributes, ({ many }) => ({
  categoryBindings: many(categoryAttributes),
  options: many(attributeOptions),
}));

export const categoryAttributesRelations = relations(categoryAttributes, ({ one }) => ({
  category: one(categories, {
    fields: [categoryAttributes.categoryId],
    references: [categories.id],
  }),
  attribute: one(attributes, {
    fields: [categoryAttributes.attributeId],
    references: [attributes.id],
  }),
}));

export const attributeOptionsRelations = relations(attributeOptions, ({ one }) => ({
  attribute: one(attributes, {
    fields: [attributeOptions.attributeId],
    references: [attributes.id],
  }),
}));

// ─── Type Exports ────────────────────────────────────────────────────────────

export type Attribute = typeof attributes.$inferSelect;
export type NewAttribute = typeof attributes.$inferInsert;
export type CategoryAttribute = typeof categoryAttributes.$inferSelect;
export type NewCategoryAttribute = typeof categoryAttributes.$inferInsert;
export type AttributeOption = typeof attributeOptions.$inferSelect;
export type NewAttributeOption = typeof attributeOptions.$inferInsert;
