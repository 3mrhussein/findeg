/**
 * Feature Flags Database Schema (ADR-0022)
 *
 * Pure scalar columns with zero outgoing FKs from `platform`.
 * `updated_by_user_id` stores an immutable actor snapshot scalar with no FK.
 */

import { serial, varchar, boolean, text, integer, timestamp } from 'drizzle-orm/pg-core';
import { platformSchema } from '../schemas';

export const featureFlags = platformSchema.table('feature_flags', {
  id: serial('id').primaryKey(),
  key: varchar('key', { length: 120 }).notNull().unique(),
  enabled: boolean('enabled').notNull().default(false),
  description: text('description'),
  /** Immutable actor snapshot scalar — no outgoing FK from platform schema. */
  updatedByUserId: integer('updated_by_user_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type FeatureFlagRow = typeof featureFlags.$inferSelect;
export type NewFeatureFlagRow = typeof featureFlags.$inferInsert;
