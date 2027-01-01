import type {
  PaymentsDatabase,
  PaymentsExecutor,
  PaymentsReadExecutor,
  PaymentsTransaction,
} from './types';

export type { PaymentsDatabase, PaymentsExecutor, PaymentsReadExecutor, PaymentsTransaction };

/**
 * Lazily resolves the shared database connection so importing `@findeg/payments`
 * never opens a connection pool at module load time.
 */
export async function resolvePaymentsDatabase(): Promise<PaymentsDatabase> {
  const { db } = await import('@findeg/db/connection');
  return db;
}

/**
 * Uses the caller-supplied executor when given, otherwise resolves the shared DB lazily.
 */
export async function resolvePaymentsExecutor(
  executor?: PaymentsReadExecutor,
): Promise<PaymentsReadExecutor> {
  if (executor) return executor;
  return resolvePaymentsDatabase();
}
