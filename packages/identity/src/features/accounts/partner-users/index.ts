import { and, eq, isNull } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema';
import { users } from '@findeg/db/schema';

export type IdentityDatabase = PostgresJsDatabase<typeof schema>;
export type IdentityTransaction = Parameters<Parameters<IdentityDatabase['transaction']>[0]>[0];
export type IdentityExecutor = IdentityDatabase | IdentityTransaction;

export interface PartnerUser {
  id: number;
  email: string;
  isActive: boolean;
  authorizationVersion: number;
}

/**
 * Sets `users.emailVerified` to `verifiedAt` only when it is currently unset.
 * Runs on the caller's executor or transaction so it commits or rolls back with it.
 */
export async function verifyUserEmailIfUnset(
  executor: IdentityExecutor,
  userId: number,
  verifiedAt: Date,
): Promise<void> {
  await executor
    .update(users)
    .set({ emailVerified: verifiedAt, updatedAt: verifiedAt })
    .where(and(eq(users.id, userId), isNull(users.emailVerified)));
}

/**
 * Reads the account fields a Partner Membership or invitation check needs.
 * Runs on the caller's executor or transaction.
 */
export async function getPartnerUserById(
  executor: IdentityExecutor,
  userId: number,
): Promise<PartnerUser | undefined> {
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
