import { and, eq } from 'drizzle-orm';
import { SYNTHETIC_DATA_MARKER_ID, syntheticDataMarker } from '@findeg/db/schema/platform';
import { assertInvariant } from '@findeg/domain-errors';
import { resolveExecutor } from '../../helpers';
import type { PlatformExecutor } from '../../types';

/**
 * Verifies the singleton `platform.synthetic_data_marker` row when `appEnv === 'staging'`.
 * No-ops outside staging so local and production startups do not query the marker table.
 */
export async function assertSyntheticDataMarker(
  executor?: PlatformExecutor,
  appEnv: string | undefined = process.env.APP_ENV,
): Promise<void> {
  if (appEnv !== 'staging') {
    return;
  }

  const db = await resolveExecutor(executor);
  let rows: { id: number; appEnv: string }[] | undefined;
  let queryFailed = false;
  try {
    rows = await db
      .select({
        id: syntheticDataMarker.id,
        appEnv: syntheticDataMarker.appEnv,
      })
      .from(syntheticDataMarker)
      .where(
        and(
          eq(syntheticDataMarker.id, SYNTHETIC_DATA_MARKER_ID),
          eq(syntheticDataMarker.appEnv, 'staging'),
        ),
      )
      .limit(1);
  } catch {
    queryFailed = true;
  }

  assertInvariant(
    !queryFailed,
    'Startup aborted: failed to verify platform.synthetic_data_marker for APP_ENV=staging.',
  );
  assertInvariant(
    rows !== undefined && rows.length > 0,
    'Startup aborted: platform.synthetic_data_marker is missing or invalid for APP_ENV=staging.',
  );
}
