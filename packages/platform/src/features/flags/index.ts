import { asc, eq } from 'drizzle-orm';
import { featureFlags, type FeatureFlagRow } from '@findeg/db/schema/platform';
import { assertInvariant } from '@findeg/domain-errors';
import { resolveExecutor } from '../../helpers';
import type { PlatformExecutor } from '../../types';

export interface FeatureFlagSetInput {
  readonly key: string;
  readonly enabled: boolean;
  readonly description?: string | null;
  readonly updatedByUserId?: number | null;
  readonly now?: Date;
}

/**
 * Reads a feature flag boolean state by key. Unknown keys default to `false`.
 */
export async function get(key: string, executor?: PlatformExecutor): Promise<boolean> {
  const db = await resolveExecutor(executor);
  const rows = await db
    .select({ enabled: featureFlags.enabled })
    .from(featureFlags)
    .where(eq(featureFlags.key, key));
  return rows.at(0)?.enabled ?? false;
}

/**
 * Creates or updates a feature flag record by key.
 */
export async function set(
  input: FeatureFlagSetInput,
  executor?: PlatformExecutor,
): Promise<FeatureFlagRow> {
  const db = await resolveExecutor(executor);
  const timestamp = input.now ?? new Date();
  const rows = await db
    .insert(featureFlags)
    .values({
      key: input.key,
      enabled: input.enabled,
      description: input.description ?? null,
      updatedByUserId: input.updatedByUserId ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .onConflictDoUpdate({
      target: featureFlags.key,
      set: {
        enabled: input.enabled,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.updatedByUserId !== undefined ? { updatedByUserId: input.updatedByUserId } : {}),
        updatedAt: timestamp,
      },
    })
    .returning();
  const row = rows.at(0);
  assertInvariant(row, `Failed to upsert feature flag "${input.key}"`);
  return row;
}

/**
 * Lists all feature flags ordered alphabetically by key.
 */
export async function list(executor?: PlatformExecutor): Promise<FeatureFlagRow[]> {
  const db = await resolveExecutor(executor);
  return db.select().from(featureFlags).orderBy(asc(featureFlags.key));
}
