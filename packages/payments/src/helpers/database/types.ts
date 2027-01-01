import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/payments';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

/**
 * Structural transaction surface derived from `@findeg/db/schema/payments`.
 * Remains assignable from full-schema, scoped-schema, and schemaless Drizzle handles.
 */
export type PaymentsTransaction = Pick<
  SchemaTransaction,
  'select' | 'insert' | 'update' | 'delete' | 'rollback'
>;

/**
 * Structural database surface derived from `@findeg/db/schema/payments`.
 */
export type PaymentsDatabase = Pick<SchemaDatabase, 'select' | 'insert' | 'update' | 'delete'> & {
  transaction<T>(fn: (tx: PaymentsTransaction) => Promise<T>): Promise<T>;
};

export type PaymentsReadExecutor = Pick<PaymentsTransaction, 'select'>;
export type PaymentsExecutor = PaymentsDatabase | PaymentsTransaction;
