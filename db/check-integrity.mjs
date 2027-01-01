import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dbDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(dbDir, '..');
const require = createRequire(import.meta.url);

/**
 * Architecture v2 nine-schema, 55-table ownership map (Spec #684, #699, #702, #706 / docs/agents/architecture-guardrails.md).
 */
export const EXPECTED_SCHEMA_TABLES = Object.freeze({
  platform: Object.freeze([
    'audit_log',
    'notifications',
    'outbox',
    'server_logs',
    'timers',
    'feature_flags',
    'synthetic_data_marker',
  ]),
  identity: Object.freeze([
    'users',
    'auth_accounts',
    'password_credentials',
    'organizations',
    'roles',
    'permissions',
    'role_permissions',
    'user_roles',
    'user_permissions',
    'organization_memberships',
    'guest_principals',
    'addresses',
    'sessions',
  ]),
  catalog: Object.freeze([
    'brands',
    'categories',
    'collections',
    'collection_tags',
    'attributes',
    'category_attributes',
    'attribute_options',
    'products',
    'product_variants',
    'variant_images',
    'variant_attributes',
    'tags',
    'product_tags',
    'search_logs',
  ]),
  partners: Object.freeze([
    'business_partners',
    'partner_access_history',
    'partner_invitations',
    'partner_invitation_tokens',
    'partner_memberships',
  ]),
  school_lists: Object.freeze([
    'partner_school_profiles',
    'school_supply_lists',
    'school_supply_list_items',
  ]),
  pricing: Object.freeze(['discount_rules', 'list_offers']),
  orders: Object.freeze([
    'orders',
    'order_items',
    'order_notes',
    'checkout_idempotency',
    'guest_access_requests',
    'guest_access_codes',
  ]),
  inventory: Object.freeze([
    'warehouses',
    'inventory_balances',
    'stock_movements',
    'stock_reservations',
  ]),
  payments: Object.freeze(['payment_methods']),
});

const DELETE_ACTION_LABELS = Object.freeze({
  a: 'NO ACTION',
  r: 'RESTRICT',
  c: 'CASCADE',
  n: 'SET NULL',
  d: 'SET DEFAULT',
});

const expectedOwnerByTable = new Map();
const expectedQualifiedTables = new Set();
for (const [schema, tables] of Object.entries(EXPECTED_SCHEMA_TABLES)) {
  for (const table of tables) {
    expectedOwnerByTable.set(table, schema);
    expectedQualifiedTables.add(`${schema}.${table}`);
  }
}

export const EXPECTED_SCHEMA_COUNT = Object.keys(EXPECTED_SCHEMA_TABLES).length;
export const EXPECTED_TABLE_COUNT = expectedQualifiedTables.size;

/**
 * Resolves the database URL for `db:check-integrity`.
 * Explicit `DATABASE_URL` or `INTEGRATION_DATABASE_URL` win before loading repo-root `.env`,
 * then `.env` values (`DATABASE_URL`, `INTEGRATION_DATABASE_URL`, or `DB_*`) are checked.
 */
export function resolveDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.INTEGRATION_DATABASE_URL) return process.env.INTEGRATION_DATABASE_URL;

  try {
    loadEnvFile(resolve(repoRoot, '.env'));
  } catch {
    // No .env file: rely on shell environment variables.
  }

  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.INTEGRATION_DATABASE_URL) return process.env.INTEGRATION_DATABASE_URL;

  const { DB_HOST = 'localhost', DB_PORT = '5432', DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  if (!DB_USER || !DB_NAME) {
    throw new Error(
      'db:check-integrity needs Postgres: set DATABASE_URL, INTEGRATION_DATABASE_URL, or DB_USER/DB_PASSWORD/DB_NAME.',
    );
  }
  const auth = DB_PASSWORD
    ? `${encodeURIComponent(DB_USER)}:${encodeURIComponent(DB_PASSWORD)}`
    : encodeURIComponent(DB_USER);
  return `postgres://${auth}@${DB_HOST}:${DB_PORT}/${encodeURIComponent(DB_NAME)}`;
}

/**
 * Uses 3-color DFS to detect whether a directed cycle exists in the schema-level FK
 * adjacency map and returns formatted cycle path strings found along back-edges
 * (not guaranteed to enumerate every elementary directed cycle).
 */
function findSchemaCycles(adjacency) {
  const cycles = [];
  const state = new Map(); // 0/undefined = unvisited, 1 = active, 2 = done
  const stack = [];
  const seen = new Set();

  const sortedNodes = [...adjacency.keys()].sort();
  function dfs(node) {
    state.set(node, 1);
    stack.push(node);

    const neighbors = [...(adjacency.get(node) ?? [])].sort();
    for (const next of neighbors) {
      const nextState = state.get(next);
      if (nextState === 1) {
        const start = stack.indexOf(next);
        const cycle = [...stack.slice(start), next];
        const key = cycle.join(' -> ');
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(key);
        }
      } else if (!nextState) {
        dfs(next);
      }
    }

    stack.pop();
    state.set(node, 2);
  }

  for (const node of sortedNodes) {
    if (!state.get(node)) dfs(node);
  }
  return cycles;
}

/**
 * Introspects Postgres system catalogs and checks:
 * 1. Exact 55-table, 9-schema ownership map (no missing, extra, or misplaced tables).
 * 2. Every cross-schema FK uses ON DELETE RESTRICT (confdeltype = 'r').
 * 3. Zero outgoing cross-schema FKs from `platform` and `catalog`.
 * 4. Strictly acyclic schema-level FK DAG.
 */
export async function checkDatabaseIntegrity(sql) {
  const violations = [];

  const tableRows = await sql`
    select table_schema, table_name
    from information_schema.tables
    where table_type = 'BASE TABLE'
      and table_schema not in ('pg_catalog', 'information_schema')
      and not (table_schema = 'drizzle' and table_name = '__drizzle_migrations')
    order by table_schema, table_name
  `;

  const actualQualified = new Set();
  const actualSchemasByTableName = new Map();

  for (const row of tableRows) {
    const qualified = `${row.table_schema}.${row.table_name}`;
    actualQualified.add(qualified);
    const schemas = actualSchemasByTableName.get(row.table_name) ?? [];
    schemas.push(row.table_schema);
    actualSchemasByTableName.set(row.table_name, schemas);

    if (!expectedQualifiedTables.has(qualified)) {
      const expectedOwner = expectedOwnerByTable.get(row.table_name);
      if (expectedOwner) {
        violations.push({
          kind: 'misplaced_table',
          message: `Table ${qualified} is misplaced; expected in schema ${expectedOwner}.`,
        });
      } else {
        violations.push({
          kind: 'extra_table',
          message: `Unexpected table ${qualified} is not in the 55-table ownership map.`,
        });
      }
    }
  }

  for (const [schema, tables] of Object.entries(EXPECTED_SCHEMA_TABLES)) {
    for (const table of tables) {
      const qualified = `${schema}.${table}`;
      if (!actualQualified.has(qualified)) {
        const foundElsewhere = actualSchemasByTableName.get(table);
        if (foundElsewhere && foundElsewhere.length > 0) {
          violations.push({
            kind: 'missing_table',
            message: `Expected table ${qualified} is missing (found in schema: ${foundElsewhere.join(', ')}).`,
          });
        } else {
          violations.push({
            kind: 'missing_table',
            message: `Expected table ${qualified} is missing.`,
          });
        }
      }
    }
  }

  const fkRows = await sql`
    select
      c.conname as constraint_name,
      src_ns.nspname as source_schema,
      src_tbl.relname as source_table,
      dst_ns.nspname as target_schema,
      dst_tbl.relname as target_table,
      c.confdeltype::text as delete_action
    from pg_constraint c
    join pg_class src_tbl on src_tbl.oid = c.conrelid
    join pg_namespace src_ns on src_ns.oid = src_tbl.relnamespace
    join pg_class dst_tbl on dst_tbl.oid = c.confrelid
    join pg_namespace dst_ns on dst_ns.oid = dst_tbl.relnamespace
    where c.contype = 'f'
      and src_ns.nspname not in ('pg_catalog', 'information_schema')
    order by src_ns.nspname, src_tbl.relname, c.conname
  `;

  const schemaAdjacency = new Map();
  let crossSchemaFkCount = 0;

  for (const fk of fkRows) {
    if (fk.source_schema === fk.target_schema) continue;
    crossSchemaFkCount += 1;

    const fkLabel = `${fk.source_schema}.${fk.source_table}.${fk.constraint_name} -> ${fk.target_schema}.${fk.target_table}`;

    if (fk.source_schema === 'platform') {
      violations.push({
        kind: 'platform_outgoing_fk',
        message: `Forbidden outgoing FK from platform schema: ${fkLabel}.`,
      });
    }

    if (fk.source_schema === 'catalog') {
      violations.push({
        kind: 'catalog_outgoing_fk',
        message: `Forbidden outgoing FK from catalog schema: ${fkLabel}.`,
      });
    }

    if (fk.delete_action !== 'r') {
      const actionLabel = DELETE_ACTION_LABELS[fk.delete_action] ?? fk.delete_action;
      violations.push({
        kind: 'cross_schema_fk_action',
        message: `Cross-schema FK ${fkLabel} uses ON DELETE ${actionLabel}; only ON DELETE RESTRICT is allowed.`,
      });
    }

    if (!schemaAdjacency.has(fk.source_schema)) {
      schemaAdjacency.set(fk.source_schema, new Set());
    }
    schemaAdjacency.get(fk.source_schema).add(fk.target_schema);
  }

  for (const cycle of findSchemaCycles(schemaAdjacency)) {
    violations.push({
      kind: 'schema_fk_cycle',
      message: `Schema-level FK cycle detected: ${cycle}.`,
    });
  }

  return {
    ok: violations.length === 0,
    schemaCount: EXPECTED_SCHEMA_COUNT,
    expectedTableCount: EXPECTED_TABLE_COUNT,
    actualTableCount: actualQualified.size,
    crossSchemaFkCount,
    violations,
  };
}

async function main() {
  const postgres = require('postgres');
  const url = resolveDatabaseUrl();
  const sql = postgres(url, {
    max: 1,
    onnotice: () => {},
    transform: { undefined: null },
  });

  try {
    const result = await checkDatabaseIntegrity(sql);
    if (!result.ok) {
      console.error(
        `Database integrity check failed with ${String(result.violations.length)} violation(s):`,
      );
      for (const violation of result.violations) {
        console.error(`  - [${violation.kind}] ${violation.message}`);
      }
      process.exitCode = 1;
      return;
    }

    console.log(
      `Database integrity OK: ${String(result.actualTableCount)} tables across ${String(result.schemaCount)} schemas, ${String(result.crossSchemaFkCount)} cross-schema RESTRICT FKs, zero platform/catalog outgoing FKs, acyclic schema FK DAG.`,
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const isCli =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isCli) {
  await main();
}
