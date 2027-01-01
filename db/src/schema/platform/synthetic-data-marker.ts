/**
 * Synthetic Data Marker Database Schema (Spec #697 / #652 §7)
 *
 * Singleton marker row proving a database contains synthetic non-production data only.
 * Pure scalar columns with zero outgoing FKs from `platform`.
 */

import { sql } from 'drizzle-orm';
import { check, smallint, text, timestamp } from 'drizzle-orm/pg-core';
import { platformSchema } from '../schemas';

export const SYNTHETIC_DATA_MARKER_ID = 1;
export const SYNTHETIC_DATA_APP_ENVS = ['local', 'staging'] as const;
export type SyntheticDataAppEnv = (typeof SYNTHETIC_DATA_APP_ENVS)[number];

export const syntheticDataMarker = platformSchema.table(
  'synthetic_data_marker',
  {
    id: smallint('id').primaryKey().default(SYNTHETIC_DATA_MARKER_ID),
    seededAt: timestamp('seeded_at', { withTimezone: true }).defaultNow().notNull(),
    appEnv: text('app_env').$type<SyntheticDataAppEnv>().notNull(),
    seedVersion: text('seed_version').notNull(),
  },
  (table) => [
    check('ck_synthetic_data_marker_singleton', sql`${table.id} = 1`),
    check('ck_synthetic_data_marker_app_env', sql`${table.appEnv} in ('local', 'staging')`),
  ],
);

export type SyntheticDataMarkerRow = typeof syntheticDataMarker.$inferSelect;
export type NewSyntheticDataMarkerRow = typeof syntheticDataMarker.$inferInsert;
