import type { PgTransactionConfig } from 'drizzle-orm/pg-core';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/orders';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

/**
 * Structural transaction surface derived from `@findeg/db/schema/orders`.
 * Includes `selectDistinct`, `selectDistinctOn`, and nested `transaction` savepoint support so
 * callers can share one transaction with `@findeg/catalog`, `@findeg/identity`, `@findeg/inventory`,
 * `@findeg/school-lists`, `@findeg/pricing`, `@findeg/payments`, and `@findeg/platform`.
 */
export type OrderTransaction = Pick<
  SchemaTransaction,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete' | 'rollback'
> & {
  transaction<T>(
    fn: (tx: OrderTransaction) => Promise<T>,
    config?: PgTransactionConfig,
  ): Promise<T>;
};

/**
 * Structural database surface derived from `@findeg/db/schema/orders`.
 */
export type OrderDatabase = Pick<
  SchemaDatabase,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete'
> & {
  transaction<T>(
    fn: (tx: OrderTransaction) => Promise<T>,
    config?: PgTransactionConfig,
  ): Promise<T>;
};

export type OrderCatalogTransaction = Pick<
  SchemaTransaction,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete' | 'rollback'
>;
export type OrderCatalogDatabase = Pick<
  SchemaDatabase,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete'
> & {
  transaction<T>(
    fn: (tx: OrderCatalogTransaction) => Promise<T>,
    config?: PgTransactionConfig,
  ): Promise<T>;
};
export type OrderReadExecutor = OrderCatalogDatabase | OrderCatalogTransaction;
export type OrderExecutor = OrderDatabase | OrderTransaction;
