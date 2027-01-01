import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  connectionOptions,
  initScript,
  migrationsFolder,
  resolveServerUrl,
  withDatabase,
} from '../../configs/vitest/postgres/server.ts';

const dbRequire = createRequire(new URL('../../db/package.json', import.meta.url));
const postgres = dbRequire('postgres');
const { drizzle } = dbRequire('drizzle-orm/postgres-js');
const { migrate } = dbRequire('drizzle-orm/postgres-js/migrator');

const ARCH_DB_PREFIX = 'findeg_arch_';
const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

async function dropDatabase(admin, database) {
  await admin`drop database if exists ${admin(database)} with (force)`;
}

async function dropStaleDatabases(admin) {
  const rows = await admin`
    select datname from pg_database where datname like ${`${ARCH_DB_PREFIX}%`}
  `;
  for (const { datname } of rows) {
    const createdAt = Number(datname.slice(ARCH_DB_PREFIX.length).split('_')[0]);
    if (Number.isFinite(createdAt) && Date.now() - createdAt > STALE_AFTER_MS) {
      await dropDatabase(admin, datname);
    }
  }
}

/**
 * Creates an ephemeral Postgres database, applies `init-db.sql` and migrations,
 * executes `fn({ databaseUrl, sql })`, and always drops the database in `finally`.
 */
export async function withMigratedDatabase(fn, options = {}) {
  const serverUrl = resolveServerUrl();
  const database = `${ARCH_DB_PREFIX}${String(Date.now())}_${randomBytes(4).toString('hex')}`;
  const databaseUrl = withDatabase(serverUrl, database);
  const targetMigrationsFolder = options.migrationsFolder ?? migrationsFolder;

  const admin = postgres(serverUrl, { ...connectionOptions, max: 1 });
  let client;
  try {
    await dropStaleDatabases(admin);
    await admin`create database ${admin(database)}`;

    client = postgres(databaseUrl, { ...connectionOptions, max: 1 });
    await client.file(initScript);
    await migrate(drizzle(client), { migrationsFolder: targetMigrationsFolder });

    return await fn({ databaseUrl, database, sql: client });
  } finally {
    if (client) await client.end({ timeout: 5 });
    await dropDatabase(admin, database);
    await admin.end({ timeout: 5 });
  }
}
