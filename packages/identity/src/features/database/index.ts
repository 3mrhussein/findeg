import { sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import { users } from '@findeg/db/schema/identity';
import type {
  IdentityDatabase,
  IdentityExecutor,
  IdentityReadExecutor,
  IdentityTransaction,
  IdentityUpdateExecutor,
} from './types';

export type {
  IdentityDatabase,
  IdentityExecutor,
  IdentityReadExecutor,
  IdentityTransaction,
  IdentityUpdateExecutor,
};

export function isIdentityTransaction(executor: IdentityExecutor): executor is IdentityTransaction {
  return 'rollback' in executor && typeof executor.rollback === 'function';
}

/**
 * Lazily loads the shared database handle only when a caller omits an explicit executor.
 * Keeps importing `@findeg/identity` connection-free.
 */
export async function resolveIdentityDatabase(): Promise<IdentityDatabase> {
  const { db } = await import('@findeg/db/connection');
  return db;
}

export async function resolveIdentityExecutor(
  executor?: IdentityExecutor,
): Promise<IdentityExecutor> {
  if (executor) return executor;
  return resolveIdentityDatabase();
}

/**
 * Runs `fn` inside a transaction, reusing an existing `IdentityTransaction` when supplied.
 */
export async function withIdentityTransaction<T>(
  executor: IdentityExecutor | undefined,
  fn: (tx: IdentityTransaction) => Promise<T>,
): Promise<T> {
  const handle = await resolveIdentityExecutor(executor);
  if (isIdentityTransaction(handle)) {
    return fn(handle);
  }
  return handle.transaction((tx) => fn(tx));
}

/** Use in the same mutation that changes a User's access-affecting identity data. */
export function advanceAuthorizationVersion(
  updates: Partial<typeof users.$inferInsert> = {},
): PgUpdateSetSource<typeof users> {
  return {
    ...updates,
    authorizationVersion: sql`${users.authorizationVersion} + 1`,
    updatedAt: new Date(),
  };
}
