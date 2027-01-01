import type {
  PricingDatabase,
  PricingExecutor,
  PricingReadExecutor,
  PricingTransaction,
} from './types';

export type { PricingDatabase, PricingExecutor, PricingReadExecutor, PricingTransaction };

/**
 * Lazily resolves the shared database connection so importing `@findeg/pricing`
 * never opens a connection pool at module load time.
 */
export async function resolvePricingDatabase(): Promise<PricingDatabase> {
  const { db } = await import('@findeg/db/connection');
  return db;
}

/**
 * Uses the caller-supplied executor when given, otherwise resolves the shared DB lazily.
 */
export async function resolvePricingExecutor(
  executor?: PricingReadExecutor,
): Promise<PricingReadExecutor> {
  if (executor) return executor;
  return resolvePricingDatabase();
}
