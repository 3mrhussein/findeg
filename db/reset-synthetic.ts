import { dirname, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import * as seeds from './seeds/index.ts';
import {
  SEED_VERSION,
  managedSchemas,
  synchronizeSeedSequences,
  truncateTables,
  writeSyntheticDataMarker,
} from './seeds/helpers/index.ts';
import { SYNTHETIC_DATA_MARKER_ID, syntheticDataMarker } from './src/schema/platform/index.ts';
import type { Db } from './src/connection.ts';

const dbDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(dbDir, '..');
const DEFAULT_MIGRATIONS_FOLDER = resolve(dbDir, 'migrations');
const DEFAULT_INIT_SCRIPT_PATH = resolve(dbDir, 'init-db.sql');
const RESET_SCHEMAS = [...managedSchemas, 'drizzle'] as const;

export type SyntheticAppEnv = 'local' | 'staging';

export interface ResetSyntheticDatabaseOptions {
  readonly databaseUrl: string;
  readonly appEnv: string | undefined;
  readonly stagingSeedStaffPassword?: string;
  readonly migrationsFolder?: string;
  readonly initScriptPath?: string;
  readonly seedVersion?: string;
  readonly runSeed?: (db: Db) => Promise<void>;
}

export interface ResetSyntheticDatabaseResult {
  readonly wasEmpty: boolean;
  readonly appEnv: SyntheticAppEnv;
  readonly seedVersion: string;
}

function assertAllowedAppEnv(appEnv: string | undefined): SyntheticAppEnv {
  if (appEnv !== 'local' && appEnv !== 'staging') {
    throw new Error(
      `Refusing to reset database: APP_ENV must be "local" or "staging" (got "${appEnv ?? ''}").`,
    );
  }
  return appEnv;
}

function assertStagingPasswordIfNeeded(
  appEnv: SyntheticAppEnv,
  stagingSeedStaffPassword: string | undefined,
): void {
  if (
    appEnv === 'staging' &&
    (!stagingSeedStaffPassword || stagingSeedStaffPassword.trim() === '')
  ) {
    throw new Error(
      'STAGING_SEED_STAFF_PASSWORD is required when APP_ENV is staging (no default fallback).',
    );
  }
}

async function listTargetBaseTables(
  client: ReturnType<typeof postgres>,
): Promise<{ tableSchema: string; tableName: string }[]> {
  const schemasToInspect = [...managedSchemas, 'public'];
  return client<{ tableSchema: string; tableName: string }[]>`
    select
      table_schema as "tableSchema",
      table_name as "tableName"
    from information_schema.tables
    where table_type = 'BASE TABLE'
      and table_schema = any(${schemasToInspect})
    order by table_schema, table_name
  `;
}

async function assertSafeToReset(
  client: ReturnType<typeof postgres>,
  drizzleDb: Db,
): Promise<{ wasEmpty: boolean }> {
  const tables = await listTargetBaseTables(client);
  if (tables.length === 0) {
    return { wasEmpty: true };
  }

  const hasMarkerTable = tables.some(
    (table) => table.tableSchema === 'platform' && table.tableName === 'synthetic_data_marker',
  );
  if (!hasMarkerTable) {
    throw new Error(
      'Refusing to reset database: database is non-empty and lacks platform.synthetic_data_marker.',
    );
  }

  const markers = await drizzleDb
    .select({
      id: syntheticDataMarker.id,
      appEnv: syntheticDataMarker.appEnv,
    })
    .from(syntheticDataMarker);

  const marker = markers.at(0);
  const valid =
    markers.length === 1 &&
    marker !== undefined &&
    marker.id === SYNTHETIC_DATA_MARKER_ID &&
    (marker.appEnv === 'local' || marker.appEnv === 'staging');

  if (!valid) {
    throw new Error(
      'Refusing to reset database: platform.synthetic_data_marker does not contain a valid singleton synthetic row.',
    );
  }

  return { wasEmpty: false };
}

async function defaultSeed(
  drizzleDb: Db,
  appEnv: SyntheticAppEnv,
  stagingSeedStaffPassword: string | undefined,
): Promise<void> {
  await truncateTables(drizzleDb);
  await seeds.seedIdentity(drizzleDb, { appEnv, stagingSeedStaffPassword });
  await seeds.seedCatalog(drizzleDb);
  await seeds.seedSales(drizzleDb);
  await seeds.seedInventory(drizzleDb);
  await seeds.seedSystem(drizzleDb);
  await synchronizeSeedSequences(drizzleDb);
}

/**
 * Safely drops, migrates, seeds, and marks a synthetic (`local` or `staging`) database.
 * Refuses to run when `APP_ENV` is not `local`/`staging` or when a non-empty database
 * lacks the singleton `platform.synthetic_data_marker` row.
 */
export async function resetSyntheticDatabase(
  options: ResetSyntheticDatabaseOptions,
): Promise<ResetSyntheticDatabaseResult> {
  const appEnv = assertAllowedAppEnv(options.appEnv);
  assertStagingPasswordIfNeeded(appEnv, options.stagingSeedStaffPassword);

  if (!options.databaseUrl) {
    throw new Error('DATABASE_URL is required to run resetSyntheticDatabase.');
  }

  const seedVersion = options.seedVersion ?? SEED_VERSION;
  const migrationsFolder = options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER;
  const initScriptPath = options.initScriptPath ?? DEFAULT_INIT_SCRIPT_PATH;

  const client = postgres(options.databaseUrl, {
    max: 1,
    onnotice: () => {},
    transform: { undefined: null },
  });
  const drizzleDb = drizzle(client, { logger: false }) as unknown as Db;

  try {
    const { wasEmpty } = await assertSafeToReset(client, drizzleDb);

    for (const schemaName of RESET_SCHEMAS) {
      await client`drop schema if exists ${client(schemaName)} cascade`;
    }

    await client.file(initScriptPath);
    await migrate(drizzleDb, { migrationsFolder });

    if (options.runSeed) {
      await options.runSeed(drizzleDb);
    } else {
      await defaultSeed(drizzleDb, appEnv, options.stagingSeedStaffPassword);
    }

    await writeSyntheticDataMarker(drizzleDb, appEnv, seedVersion);

    return { wasEmpty, appEnv, seedVersion };
  } finally {
    await client.end({ timeout: 5 });
  }
}

function resolveCliDatabaseUrl(): string {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL;
  }
  try {
    loadEnvFile(resolve(repoRoot, '.env'));
  } catch {
    // Container runs supply env vars directly without a repo-root .env file.
  }
  return process.env.DATABASE_URL ?? '';
}

async function main(): Promise<void> {
  const databaseUrl = resolveCliDatabaseUrl();
  const appEnv = process.env.APP_ENV ?? 'local';
  const result = await resetSyntheticDatabase({
    databaseUrl,
    appEnv,
    stagingSeedStaffPassword: process.env.STAGING_SEED_STAFF_PASSWORD,
  });
  console.log(
    `Synthetic database reset complete (appEnv=${result.appEnv}, seedVersion=${result.seedVersion}, wasEmpty=${String(result.wasEmpty)}).`,
  );
}

const isCli =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCli) {
  await main().catch((error: unknown) => {
    console.error('Synthetic database reset failed:', error);
    process.exitCode = 1;
  });
}
