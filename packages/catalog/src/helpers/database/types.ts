import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/catalog';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

/**
 * Structural transaction surface derived from the scoped `catalog` schema.
 * Accepts full-schema, scoped, or schemaless Drizzle transactions.
 */
export type CatalogTransaction = Pick<
  SchemaTransaction,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete' | 'rollback'
>;

/**
 * Structural database surface derived from the scoped `catalog` schema.
 */
export type CatalogDatabase = Pick<
  SchemaDatabase,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete'
> & {
  transaction<T>(fn: (tx: CatalogTransaction) => Promise<T>): Promise<T>;
};

export type CatalogExecutor = CatalogDatabase | CatalogTransaction;

/** Runs inside the deletion transaction before variant/product rows are removed. */
export type BeforeDeleteVariants = (tx: CatalogTransaction, variantIds: number[]) => Promise<void>;
