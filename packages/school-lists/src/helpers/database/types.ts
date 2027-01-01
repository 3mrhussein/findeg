import type { PgTransactionConfig } from 'drizzle-orm/pg-core';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/school-lists';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

/**
 * Structural transaction surface derived from `@findeg/db/schema/school-lists`.
 * Includes `selectDistinct` and `selectDistinctOn` for seamless interop with `@findeg/catalog`.
 */
export type SchoolSupplyListTransaction = Pick<
  SchemaTransaction,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete' | 'rollback'
>;

/**
 * Structural database surface derived from `@findeg/db/schema/school-lists`.
 */
export type SchoolSupplyListDatabase = Pick<
  SchemaDatabase,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete'
> & {
  transaction<T>(
    fn: (tx: SchoolSupplyListTransaction) => Promise<T>,
    config?: PgTransactionConfig,
  ): Promise<T>;
};

export type SchoolSupplyListReadExecutor = Pick<
  SchoolSupplyListTransaction,
  'select' | 'selectDistinct'
>;
export type SchoolSupplyListExecutor = SchoolSupplyListDatabase | SchoolSupplyListTransaction;
