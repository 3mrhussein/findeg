/**
 * Single authoritative table-ownership map for the 9 target Postgres schemas.
 *
 * Phase 2a (#675): all 52 tables sit in the nine bounded-context schemas
 * (`identity`, `catalog`, `orders`, `pricing`, `payments`, `inventory`,
 * `partners`, `school_lists`, `platform`) with zero cross-schema foreign keys.
 */
export const TABLE_OWNERSHIP_MAP = Object.freeze({
  identity: Object.freeze([
    'addresses',
    'auth_accounts',
    'guest_principals',
    'organization_memberships',
    'organizations',
    'password_credentials',
    'permissions',
    'role_permissions',
    'roles',
    'user_permissions',
    'user_roles',
    'users',
  ]),
  catalog: Object.freeze([
    'attributes',
    'brands',
    'categories',
    'collection_tags',
    'collections',
    'product_attributes',
    'product_tags',
    'product_variants',
    'products',
    'review_helpful_votes',
    'reviews',
    'tags',
    'variant_attributes',
    'variant_images',
  ]),
  orders: Object.freeze([
    'checkout_idempotency',
    'guest_access_codes',
    'guest_access_requests',
    'order_items',
    'order_notes',
    'orders',
  ]),
  pricing: Object.freeze(['discount_rules', 'list_offers']),
  payments: Object.freeze(['payment_methods']),
  inventory: Object.freeze([
    'inventory_balances',
    'stock_movements',
    'stock_reservations',
    'warehouses',
  ]),
  partners: Object.freeze([
    'business_partners',
    'partner_access_history',
    'partner_invitation_tokens',
    'partner_invitations',
    'partner_memberships',
  ]),
  school_lists: Object.freeze([
    'partner_school_profiles',
    'school_supply_list_items',
    'school_supply_lists',
  ]),
  platform: Object.freeze(['audit_log', 'notifications', 'outbox', 'search_logs', 'server_logs']),
});

export const MANAGED_SCHEMAS = Object.freeze(Object.keys(TABLE_OWNERSHIP_MAP));

/**
 * Compare a database's actual tables and foreign keys against an ownership map.
 *
 * @param {object} actual
 * @param {Array<{ schema: string, table: string }>} actual.tables
 * @param {Array<{ name: string, sourceSchema: string, sourceTable: string, targetSchema: string, targetTable: string }>} actual.foreignKeys
 * @param {Record<string, readonly string[]>} [ownershipMap]
 * @returns {{
 *   ok: boolean,
 *   missingTables: Array<{ schema: string, table: string }>,
 *   extraTables: Array<{ schema: string, table: string }>,
 *   misplacedTables: Array<{ table: string, expectedSchema: string, actualSchema: string }>,
 *   crossSchemaForeignKeys: Array<{ name: string, sourceSchema: string, sourceTable: string, targetSchema: string, targetTable: string }>,
 * }}
 */
export function checkDatabaseOwnership(
  { tables, foreignKeys },
  ownershipMap = TABLE_OWNERSHIP_MAP,
) {
  const expectedByKey = new Map();
  const expectedSchemaByTable = new Map();

  for (const [schema, tableList] of Object.entries(ownershipMap)) {
    for (const table of tableList) {
      expectedByKey.set(`${schema}.${table}`, { schema, table });
      expectedSchemaByTable.set(table, schema);
    }
  }

  const actualByKey = new Map();
  for (const entry of tables) {
    actualByKey.set(`${entry.schema}.${entry.table}`, entry);
  }

  const missingTables = [];
  const extraTables = [];
  const misplacedTables = [];
  const misplacedTableNames = new Set();

  for (const entry of actualByKey.values()) {
    const key = `${entry.schema}.${entry.table}`;
    if (expectedByKey.has(key)) continue;

    const expectedSchema = expectedSchemaByTable.get(entry.table);
    if (expectedSchema && expectedSchema !== entry.schema) {
      misplacedTables.push({
        table: entry.table,
        expectedSchema,
        actualSchema: entry.schema,
      });
      misplacedTableNames.add(`${expectedSchema}.${entry.table}`);
    } else {
      extraTables.push({ schema: entry.schema, table: entry.table });
    }
  }

  for (const [key, expected] of expectedByKey.entries()) {
    if (!actualByKey.has(key) && !misplacedTableNames.has(key)) {
      missingTables.push(expected);
    }
  }

  const crossSchemaForeignKeys = foreignKeys.filter((fk) => fk.sourceSchema !== fk.targetSchema);

  const ok =
    missingTables.length === 0 &&
    extraTables.length === 0 &&
    misplacedTables.length === 0 &&
    crossSchemaForeignKeys.length === 0;

  return {
    ok,
    missingTables,
    extraTables,
    misplacedTables,
    crossSchemaForeignKeys,
  };
}

/**
 * Format violations from checkDatabaseOwnership into human-readable lines.
 */
export function formatOwnershipReport(result) {
  const lines = [];

  for (const m of result.missingTables) {
    lines.push(`MISSING TABLE: ${m.schema}.${m.table}`);
  }
  for (const e of result.extraTables) {
    lines.push(`EXTRA TABLE: ${e.schema}.${e.table}`);
  }
  for (const p of result.misplacedTables) {
    lines.push(
      `MISPLACED TABLE: ${p.table} found in "${p.actualSchema}", expected "${p.expectedSchema}"`,
    );
  }
  for (const fk of result.crossSchemaForeignKeys) {
    lines.push(
      `CROSS-SCHEMA FK: ${fk.name} (${fk.sourceSchema}.${fk.sourceTable} -> ${fk.targetSchema}.${fk.targetTable})`,
    );
  }

  return lines.join('\n');
}
