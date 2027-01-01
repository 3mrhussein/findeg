import type { InventoryExecutor, InventoryQueryDatabase, InventoryQueryTransaction } from './types';

export type { InventoryExecutor, InventoryQueryDatabase, InventoryQueryTransaction } from './types';

/**
 * Detects whether an executor is already inside an active transaction.
 */
export function isInventoryTransaction(
  executor: InventoryExecutor,
): executor is InventoryQueryTransaction {
  return 'rollback' in executor && typeof executor.rollback === 'function';
}

/**
 * Lazily resolves the shared database connection so importing `@findeg/inventory`
 * never opens a database pool at module load time.
 */
export async function resolveInventoryDatabase(): Promise<InventoryQueryDatabase> {
  const { db } = await import('@findeg/db/connection');
  return db;
}

/**
 * Uses the caller-supplied executor when given, otherwise loads the default DB lazily.
 */
export async function resolveInventoryExecutor(
  executor?: InventoryExecutor,
): Promise<InventoryExecutor> {
  if (executor) return executor;
  return resolveInventoryDatabase();
}

/**
 * Runs `fn` inside a Postgres transaction, reusing an active transaction when supplied.
 */
export async function withInventoryTransaction<T>(
  tx: InventoryExecutor | undefined,
  fn: (activeTx: InventoryQueryTransaction) => Promise<T>,
): Promise<T> {
  if (!tx) {
    const database = await resolveInventoryDatabase();
    return database.transaction((innerTx) => fn(innerTx));
  }
  if (isInventoryTransaction(tx)) {
    return fn(tx);
  }
  return tx.transaction((innerTx) => fn(innerTx));
}
