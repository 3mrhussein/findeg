import { assertInvariant } from '@findeg/domain-errors';
import { OUTBOX_BACKOFF_BASE_SECONDS, OUTBOX_BACKOFF_CAP_SECONDS } from './constants';
import type { PlatformDatabase, PlatformExecutor, PlatformTransaction } from './types';

/**
 * Detects whether a database handle is already an active transaction.
 */
export function isPlatformTransaction(executor: PlatformExecutor): executor is PlatformTransaction {
  return 'rollback' in executor && typeof executor.rollback === 'function';
}

/**
 * Lazily loads the shared database handle only when a caller omits an explicit executor.
 * Keeps importing `@findeg/platform` completely connection-free.
 */
export async function resolveDefaultDatabase(): Promise<PlatformDatabase> {
  const { db } = await import('@findeg/db/connection');
  return db;
}

export async function resolveExecutor(executor?: PlatformExecutor): Promise<PlatformExecutor> {
  if (executor) return executor;
  return resolveDefaultDatabase();
}

/**
 * Runs `fn` inside a Postgres transaction. When passed an existing `PlatformTransaction`,
 * reuses it directly so nested platform calls stay atomic with the caller's work.
 */
export async function withTransaction<T>(fn: (tx: PlatformTransaction) => Promise<T>): Promise<T>;
export async function withTransaction<T>(
  executor: PlatformExecutor,
  fn: (tx: PlatformTransaction) => Promise<T>,
): Promise<T>;
export async function withTransaction<T>(
  executorOrFn: PlatformExecutor | ((tx: PlatformTransaction) => Promise<T>),
  maybeFn?: (tx: PlatformTransaction) => Promise<T>,
): Promise<T> {
  if (typeof executorOrFn === 'function') {
    const database = await resolveDefaultDatabase();
    return database.transaction((tx) => executorOrFn(tx));
  }
  const fn = maybeFn;
  assertInvariant(fn, 'withTransaction requires a callback function');
  if (isPlatformTransaction(executorOrFn)) {
    return fn(executorOrFn);
  }
  return executorOrFn.transaction((tx) => fn(tx));
}

/**
 * Exponential retry backoff in seconds: 30s * 2^(attempts - 1), capped at 1 hour.
 */
export function computeBackoffSeconds(
  attempts: number,
  baseSeconds = OUTBOX_BACKOFF_BASE_SECONDS,
  capSeconds = OUTBOX_BACKOFF_CAP_SECONDS,
): number {
  const exponent = Math.max(attempts - 1, 0);
  return Math.min(baseSeconds * 2 ** exponent, capSeconds);
}
