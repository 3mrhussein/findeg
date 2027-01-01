/**
 * Search Logs Database Schema
 */

import { text, integer, timestamp, uuid } from 'drizzle-orm/pg-core';
import { platformSchema } from '../schemas';
import { sql } from 'drizzle-orm';

/**
 * search_logs
 */
export const searchLogs = platformSchema.table('search_logs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),

  /** What was searched */
  query: text('query').notNull(),

  /** Search locale */
  locale: text('locale').notNull(),

  /** Results count shown to user */
  resultsCount: integer('results_count').notNull(),

  /** Immutable user snapshot scalar — no outgoing FK from platform schema. */
  userId: integer('user_id'),

  /** Anonymized session identifier or userId */
  sessionId: text('session_id'),

  /** Optional: recording the first result clicked */
  clickedProductId: integer('clicked_product_id'),

  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export type SearchLog = typeof searchLogs.$inferSelect;
export type NewSearchLog = typeof searchLogs.$inferInsert;
