import type {
  SchoolSupplyListDatabase,
  SchoolSupplyListExecutor,
  SchoolSupplyListReadExecutor,
  SchoolSupplyListTransaction,
} from './types';

export type {
  SchoolSupplyListDatabase,
  SchoolSupplyListExecutor,
  SchoolSupplyListReadExecutor,
  SchoolSupplyListTransaction,
};

/**
 * Lazily resolves the shared database handle so importing `@findeg/school-lists`
 * never opens a pool at module load time.
 */
export async function resolveSchoolListDatabase(): Promise<SchoolSupplyListDatabase> {
  const { db } = await import('@findeg/db/connection');
  return db;
}

/**
 * Uses the caller-supplied executor when provided, otherwise resolves the shared DB lazily.
 */
export async function resolveSchoolListExecutor(
  executor?: SchoolSupplyListReadExecutor,
): Promise<SchoolSupplyListReadExecutor> {
  if (executor) return executor;
  return resolveSchoolListDatabase();
}
