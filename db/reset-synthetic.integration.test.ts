import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { describe, expect, it } from 'vitest';
import {
  connectionOptions,
  initScript,
  migrationsFolder,
  resolveServerUrl,
  withDatabase,
} from '../configs/vitest/postgres/server';
import { checkDatabaseIntegrity } from './check-integrity.mjs';
import { syntheticDataMarker } from './src/schema/platform';
import { resetSyntheticDatabase } from './reset-synthetic';

async function withEmptyTempDatabase(
  fn: (ctx: { databaseUrl: string; client: ReturnType<typeof postgres> }) => Promise<void>,
): Promise<void> {
  const serverUrl = resolveServerUrl();
  const database = `findeg_reset_${String(Date.now())}_${randomBytes(4).toString('hex')}`;
  const databaseUrl = withDatabase(serverUrl, database);

  const admin = postgres(serverUrl, { ...connectionOptions, max: 1 });
  let client: ReturnType<typeof postgres> | undefined;
  try {
    await admin`create database ${admin(database)}`;
    client = postgres(databaseUrl, { ...connectionOptions, max: 1 });
    await fn({ databaseUrl, client });
  } finally {
    if (client) await client.end({ timeout: 5 });
    await admin`drop database if exists ${admin(database)} with (force)`;
    await admin.end({ timeout: 5 });
  }
}

async function listUserTables(client: ReturnType<typeof postgres>): Promise<string[]> {
  const rows = await client<{ qualified: string }[]>`
    select table_schema || '.' || table_name as qualified
    from information_schema.tables
    where table_type = 'BASE TABLE'
      and table_schema in (
        'public',
        'platform',
        'identity',
        'catalog',
        'partners',
        'school_lists',
        'pricing',
        'orders',
        'inventory',
        'payments'
      )
    order by qualified
  `;
  return rows.map((row) => row.qualified);
}

describe('resetSyntheticDatabase (Postgres 16)', () => {
  it('refuses unset APP_ENV, APP_ENV=production, and unknown values without dropping tables', async () => {
    await withEmptyTempDatabase(async ({ databaseUrl, client }) => {
      await client.unsafe('create table public.keep_me (id int primary key)');

      await expect(resetSyntheticDatabase({ databaseUrl, appEnv: undefined })).rejects.toThrow(
        /local.*staging/i,
      );

      await expect(resetSyntheticDatabase({ databaseUrl, appEnv: 'production' })).rejects.toThrow(
        /local.*staging/i,
      );

      await expect(resetSyntheticDatabase({ databaseUrl, appEnv: 'qa' })).rejects.toThrow(
        /local.*staging/i,
      );

      expect(await listUserTables(client)).toEqual(['public.keep_me']);
    });
  });

  it('refuses APP_ENV=staging when STAGING_SEED_STAFF_PASSWORD is missing', async () => {
    await withEmptyTempDatabase(async ({ databaseUrl }) => {
      await expect(
        resetSyntheticDatabase({
          databaseUrl,
          appEnv: 'staging',
          stagingSeedStaffPassword: '',
        }),
      ).rejects.toThrow(/STAGING_SEED_STAFF_PASSWORD/);
    });
  });

  it('refuses an unmarked non-empty database without dropping any table', async () => {
    await withEmptyTempDatabase(async ({ databaseUrl, client }) => {
      await client.unsafe('create table public.real_customer_data (id int primary key)');

      await expect(resetSyntheticDatabase({ databaseUrl, appEnv: 'local' })).rejects.toThrow(
        /synthetic_data_marker/i,
      );

      expect(await listUserTables(client)).toEqual(['public.real_customer_data']);
    });
  });

  it('refuses a migrated database missing the singleton marker row without dropping tables', async () => {
    await withEmptyTempDatabase(async ({ databaseUrl, client }) => {
      await client.file(initScript);
      await migrate(drizzle(client), { migrationsFolder });
      const before = await listUserTables(client);
      expect(before.length).toBe(55);

      await expect(
        resetSyntheticDatabase({
          databaseUrl,
          appEnv: 'staging',
          stagingSeedStaffPassword: 'test-staging-password',
        }),
      ).rejects.toThrow(/synthetic_data_marker/i);

      expect(await listUserTables(client)).toEqual(before);
    });
  });

  it('succeeds on an empty database, migrates, seeds, and writes the staging marker', async () => {
    await withEmptyTempDatabase(async ({ databaseUrl, client }) => {
      const result = await resetSyntheticDatabase({
        databaseUrl,
        appEnv: 'staging',
        stagingSeedStaffPassword: 'test-staging-password',
      });

      expect(result.wasEmpty).toBe(true);
      expect(result.appEnv).toBe('staging');
      expect(result.seedVersion).toBe('phase-3');

      const integrity = await checkDatabaseIntegrity(client);
      expect(integrity.ok, JSON.stringify(integrity.violations)).toBe(true);
      expect(integrity.actualTableCount).toBe(55);

      const markers = await drizzle(client).select().from(syntheticDataMarker);
      expect(markers).toHaveLength(1);
      expect(markers.at(0)?.id).toBe(1);
      expect(markers.at(0)?.appEnv).toBe('staging');
      expect(markers.at(0)?.seedVersion).toBe('phase-3');
    });
  });

  it('succeeds on a marked staging database and replaces schemas cleanly', async () => {
    await withEmptyTempDatabase(async ({ databaseUrl, client }) => {
      await resetSyntheticDatabase({
        databaseUrl,
        appEnv: 'staging',
        stagingSeedStaffPassword: 'test-staging-password',
        runSeed: async () => {},
      });

      const second = await resetSyntheticDatabase({
        databaseUrl,
        appEnv: 'staging',
        stagingSeedStaffPassword: 'test-staging-password',
        seedVersion: 'phase-3-reseed',
        runSeed: async () => {},
      });

      expect(second.wasEmpty).toBe(false);
      expect(second.seedVersion).toBe('phase-3-reseed');

      const markers = await drizzle(client).select().from(syntheticDataMarker);
      expect(markers).toHaveLength(1);
      expect(markers.at(0)?.id).toBe(1);
      expect(markers.at(0)?.appEnv).toBe('staging');
      expect(markers.at(0)?.seedVersion).toBe('phase-3-reseed');
    });
  });
});
