import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/inventory';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

/**
 * Structural transaction surface derived from the scoped `inventory` schema.
 * Accepts full-schema, scoped, or schemaless Drizzle transactions.
 */
export type InventoryQueryTransaction = Pick<
  SchemaTransaction,
  'select' | 'selectDistinct' | 'insert' | 'update' | 'delete' | 'rollback'
>;

/**
 * Structural database surface derived from the scoped `inventory` schema.
 */
export type InventoryQueryDatabase = Pick<
  SchemaDatabase,
  'select' | 'selectDistinct' | 'insert' | 'update' | 'delete'
> & {
  transaction<T>(fn: (tx: InventoryQueryTransaction) => Promise<T>): Promise<T>;
};

export type InventoryExecutor = InventoryQueryDatabase | InventoryQueryTransaction;
