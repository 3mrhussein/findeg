import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/pricing';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

/**
 * Structural transaction surface derived from `@findeg/db/schema/pricing`.
 * Remains assignable from full-schema, scoped-schema, and schemaless Drizzle handles.
 */
export type PricingTransaction = Pick<
  SchemaTransaction,
  'select' | 'insert' | 'update' | 'delete' | 'rollback'
>;

/**
 * Structural database surface derived from `@findeg/db/schema/pricing`.
 */
export type PricingDatabase = Pick<SchemaDatabase, 'select' | 'insert' | 'update' | 'delete'> & {
  transaction<T>(fn: (tx: PricingTransaction) => Promise<T>): Promise<T>;
};

export type PricingReadExecutor = Pick<PricingTransaction, 'select'>;
export type PricingExecutor = PricingDatabase | PricingTransaction;
