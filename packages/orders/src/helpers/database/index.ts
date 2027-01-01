import type { OrderDatabase, OrderExecutor, OrderReadExecutor, OrderTransaction } from './types';

export type { OrderDatabase, OrderExecutor, OrderReadExecutor, OrderTransaction };

/**
 * Detects whether a database handle is already an active transaction.
 */
export function isOrderTransaction(executor: OrderExecutor): executor is OrderTransaction {
  return 'rollback' in executor && typeof executor.rollback === 'function';
}

/**
 * Lazily resolves the shared database connection so importing `@findeg/orders`
 * never opens a connection pool at module load time.
 */
export async function resolveOrderDatabase(): Promise<OrderDatabase> {
  const { db } = await import('@findeg/db/connection');
  return db;
}

/**
 * Uses the caller-supplied executor when provided, otherwise resolves the shared DB lazily.
 */
export async function resolveOrderExecutor(
  executor?: OrderReadExecutor,
): Promise<OrderReadExecutor> {
  if (executor) return executor;
  return resolveOrderDatabase();
}

/**
 * Runs `fn` inside a Postgres transaction, reusing an existing transaction when supplied.
 */
export async function withOrderTransaction<T>(
  tx: OrderTransaction | undefined,
  fn: (activeTx: OrderTransaction) => Promise<T>,
): Promise<T> {
  if (tx) return fn(tx);
  const database = await resolveOrderDatabase();
  return database.transaction((innerTx) => fn(innerTx));
}
