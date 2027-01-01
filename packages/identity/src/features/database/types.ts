import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/identity';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

/**
 * Structural transaction surface derived from the scoped `identity` schema.
 * Remains assignable from full-schema, scoped-schema, and schemaless Drizzle handles.
 */
export type IdentityTransaction = Pick<
  SchemaTransaction,
  'select' | 'selectDistinct' | 'insert' | 'update' | 'delete' | 'rollback'
>;

/**
 * Structural database surface derived from the scoped `identity` schema.
 */
export type IdentityDatabase = Pick<
  SchemaDatabase,
  'select' | 'selectDistinct' | 'insert' | 'update' | 'delete'
> & {
  transaction<T>(fn: (tx: IdentityTransaction) => Promise<T>): Promise<T>;
};

export type IdentityExecutor = IdentityDatabase | IdentityTransaction;

/** Narrow read-only executor accepted by public cross-context user lookup queries. */
export type IdentityReadExecutor = Pick<IdentityTransaction, 'select'>;

/** Narrow update executor accepted by public cross-context user mutation helpers. */
export type IdentityUpdateExecutor = Pick<IdentityTransaction, 'update'>;
