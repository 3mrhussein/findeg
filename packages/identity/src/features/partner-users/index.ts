import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/identity';
import { users } from '@findeg/db/schema/identity';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

// Structural surface avoids Drizzle's invariant `schema.relations` mismatch when callers
// pass a full-schema database or transaction handle.
export type IdentityDatabase = Pick<SchemaDatabase, 'select' | 'update'>;
export type IdentityTransaction = Pick<SchemaTransaction, 'select' | 'update' | 'rollback'>;
export type IdentityExecutor = IdentityDatabase | IdentityTransaction;

export interface PartnerUserSummary {
  id: number;
  email: string;
  isActive: boolean;
  authorizationVersion: number;
}

export interface PartnerUserProfile {
  id: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
}

/** Reads the account state Partners needs to validate a session or invitation acceptance. */
export async function getPartnerUserById(
  executor: IdentityExecutor,
  userId: number,
): Promise<PartnerUserSummary | undefined> {
  const [row] = await executor
    .select({
      id: users.id,
      email: users.email,
      isActive: users.isActive,
      authorizationVersion: users.authorizationVersion,
    })
    .from(users)
    .where(eq(users.id, userId));
  return row;
}

/** Batch-loads member profile fields for Partners without cross-schema JOINs. */
export async function getPartnerUsersByIds(
  executor: IdentityExecutor,
  userIds: number[],
): Promise<PartnerUserProfile[]> {
  if (userIds.length === 0) return [];
  return executor
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
    })
    .from(users)
    .where(inArray(users.id, userIds));
}

/**
 * Finds user IDs matching a case-insensitive email.
 * `users.email` is stored as entered and its unique index is case-sensitive, so the match
 * lowercases the column expression.
 */
export async function findPartnerUserIdsByEmail(
  executor: IdentityExecutor,
  email: string,
): Promise<number[]> {
  const normalized = email.trim().toLowerCase();
  const rows = await executor
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${normalized}`);
  return rows.map((row) => row.id);
}

/** Marks a user's email verified within the caller's transaction when not already verified. */
export async function verifyUserEmailIfUnset(
  executor: IdentityTransaction,
  userId: number,
  verifiedAt: Date,
): Promise<void> {
  await executor
    .update(users)
    .set({ emailVerified: verifiedAt, updatedAt: verifiedAt })
    .where(and(eq(users.id, userId), isNull(users.emailVerified)));
}
