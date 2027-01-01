import postgres from 'postgres';
import env from '@findeg/env/database';
import {
  MANAGED_SCHEMAS,
  checkDatabaseOwnership,
  formatOwnershipReport,
} from '../scripts/architecture/db-ownership-map.mjs';

const databaseUrl = env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required to run db:check-ownership');
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1 });

try {
  const tables = await sql<{ schema: string; table: string }[]>`
    SELECT table_schema AS schema, table_name AS table
    FROM information_schema.tables
    WHERE table_type = 'BASE TABLE'
      AND table_schema NOT IN ('pg_catalog', 'information_schema', 'drizzle')
    ORDER BY table_schema, table_name
  `;

  const foreignKeys = await sql<
    {
      name: string;
      sourceSchema: string;
      sourceTable: string;
      targetSchema: string;
      targetTable: string;
    }[]
  >`
    SELECT
      c.conname AS name,
      src_ns.nspname AS "sourceSchema",
      src_tbl.relname AS "sourceTable",
      tgt_ns.nspname AS "targetSchema",
      tgt_tbl.relname AS "targetTable"
    FROM pg_constraint c
    JOIN pg_class src_tbl ON src_tbl.oid = c.conrelid
    JOIN pg_namespace src_ns ON src_ns.oid = src_tbl.relnamespace
    JOIN pg_class tgt_tbl ON tgt_tbl.oid = c.confrelid
    JOIN pg_namespace tgt_ns ON tgt_ns.oid = tgt_tbl.relnamespace
    WHERE c.contype = 'f'
      AND (
        src_ns.nspname = ANY(${sql.array([...MANAGED_SCHEMAS])})
        OR tgt_ns.nspname = ANY(${sql.array([...MANAGED_SCHEMAS])})
      )
    ORDER BY src_ns.nspname, src_tbl.relname, c.conname
  `;

  const result = checkDatabaseOwnership({ tables, foreignKeys });
  if (!result.ok) {
    console.error('❌ Database ownership check failed:\n' + formatOwnershipReport(result));
    process.exitCode = 1;
  } else {
    console.log(
      `✅ Database ownership check passed: ${tables.length} tables across ${MANAGED_SCHEMAS.length} schemas, 0 cross-schema foreign keys.`,
    );
  }
} finally {
  await sql.end();
}
