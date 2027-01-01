import type { CatalogDatabase, CatalogExecutor, CatalogTransaction } from './types';

export type {
  BeforeDeleteVariants,
  CatalogDatabase,
  CatalogExecutor,
  CatalogTransaction,
} from './types';

/**
 * Detects whether an executor is already inside an active transaction.
 */
export function isCatalogTransaction(executor: CatalogExecutor): executor is CatalogTransaction {
  return 'rollback' in executor && typeof executor.rollback === 'function';
}

/**
 * Lazily resolves the shared database connection so importing `@findeg/catalog`
 * never opens a database pool at module load time.
 */
export async function resolveCatalogDatabase(): Promise<CatalogDatabase> {
  const { db } = await import('@findeg/db/connection');
  return db;
}

/**
 * Uses the caller-supplied executor when given, otherwise loads the default DB lazily.
 */
export async function resolveCatalogExecutor(executor?: CatalogExecutor): Promise<CatalogExecutor> {
  if (executor) return executor;
  return resolveCatalogDatabase();
}

/**
 * Runs `fn` inside a Postgres transaction, reusing an active `CatalogTransaction` when supplied.
 */
export async function withCatalogTransaction<T>(
  fn: (tx: CatalogTransaction) => Promise<T>,
): Promise<T>;
export async function withCatalogTransaction<T>(
  executor: CatalogExecutor,
  fn: (tx: CatalogTransaction) => Promise<T>,
): Promise<T>;
export async function withCatalogTransaction<T>(
  executorOrFn: CatalogExecutor | ((tx: CatalogTransaction) => Promise<T>),
  maybeFn?: (tx: CatalogTransaction) => Promise<T>,
): Promise<T> {
  if (typeof executorOrFn === 'function') {
    const database = await resolveCatalogDatabase();
    return database.transaction((tx) => executorOrFn(tx));
  }
  if (!maybeFn) {
    throw new TypeError('withCatalogTransaction requires a callback function');
  }
  if (isCatalogTransaction(executorOrFn)) {
    return maybeFn(executorOrFn);
  }
  return executorOrFn.transaction((tx) => maybeFn(tx));
}
