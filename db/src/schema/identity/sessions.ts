import { sql } from 'drizzle-orm';
import { check, index, integer, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { identitySchema } from '../schemas';
import { users } from './users';

export const SESSION_REALMS = ['staff', 'customer'] as const;
export type SessionRealm = (typeof SESSION_REALMS)[number];

/**
 * Server-side opaque sessions for Staff and Customer realms.
 * Stores only the SHA-256 hex digest of each raw cookie token; raw tokens are never persisted.
 */
export const sessions = identitySchema.table(
  'sessions',
  {
    id: serial('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    realm: text('realm').$type<SessionRealm>().notNull(),
    principalId: integer('principal_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('uq_sessions_token_hash').on(table.tokenHash),
    index('idx_sessions_principal_realm').on(table.principalId, table.realm),
    index('idx_sessions_expires_at').on(table.expiresAt),
    check('ck_sessions_realm', sql`${table.realm} in ('staff', 'customer')`),
  ],
);

export type SessionRow = typeof sessions.$inferSelect;
export type NewSessionRow = typeof sessions.$inferInsert;
