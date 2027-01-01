/**
 * Worker Timers Database Schema (ADR-0022)
 *
 * Pure scalar columns with zero outgoing FKs from `platform`. The single worker
 * process claims due `pending` rows ordered by `run_at` using `FOR UPDATE SKIP LOCKED`.
 */

import { serial, text, integer, jsonb, timestamp, index, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { platformSchema } from '../schemas';
import { inList } from '../sql-values';

export const TIMER_STATUSES = ['pending', 'claimed', 'completed', 'failed', 'cancelled'] as const;
export type TimerStatus = (typeof TIMER_STATUSES)[number];

export const timers = platformSchema.table(
  'timers',
  {
    id: serial('id').primaryKey(),
    kind: text('kind').notNull(),
    /** Optional caller-derived idempotency key; Postgres allows multiple NULLs. */
    dedupeKey: text('dedupe_key').unique(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    runAt: timestamp('run_at', { withTimezone: true }).notNull(),
    status: text('status').$type<TimerStatus>().notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    claimedBy: text('claimed_by'),
    lastError: text('last_error'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_timers_due').on(table.status, table.runAt),
    check('ck_timers_status', sql`${table.status} in (${inList(TIMER_STATUSES)})`),
  ],
);

export type TimerRow = typeof timers.$inferSelect;
export type NewTimerRow = typeof timers.$inferInsert;
