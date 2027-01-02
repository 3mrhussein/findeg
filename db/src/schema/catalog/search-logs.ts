/**
 * Search Logs Database Schema (catalog-owned, no PII user/session columns).
 */

import { text, integer, timestamp, uuid } from 'drizzle-orm/pg-core';
import { catalogSchema } from '../schemas';
import { sql } from 'drizzle-orm';

/**
 * catalog.search_logs
 */
export const searchLogs = catalogSchema.table('search_logs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),

  /** What was searched */
  query: text('query').notNull(),

  /** Search locale */
  locale: text('locale').notNull(),

  /** Results count shown to user */
  resultsCount: integer('results_count').notNull(),

  /** Optional: recording the first result clicked */
  clickedProductId: integer('clicked_product_id'),

  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export type SearchLog = typeof searchLogs.$inferSelect;
export type NewSearchLog = typeof searchLogs.$inferInsert;
