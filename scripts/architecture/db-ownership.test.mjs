import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TABLE_OWNERSHIP_MAP,
  checkDatabaseOwnership,
  formatOwnershipReport,
} from './db-ownership-map.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const migrationsDir = path.join(repoRoot, 'db', 'migrations');

function allExpectedTables() {
  const tables = [];
  for (const [schema, list] of Object.entries(TABLE_OWNERSHIP_MAP)) {
    for (const table of list) {
      tables.push({ schema, table });
    }
  }
  return tables;
}

function parseMigrationsSql() {
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const tables = [];
  const foreignKeys = [];
  let combinedSql = '';

  for (const file of files) {
    const content = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    combinedSql += `\n-- FILE: ${file}\n${content}`;

    for (const match of content.matchAll(/CREATE TABLE\s+"([^"]+)"\."([^"]+)"\s*\(/gi)) {
      tables.push({ schema: match[1], table: match[2] });
    }

    for (const match of content.matchAll(
      /ALTER TABLE\s+"([^"]+)"\."([^"]+)"\s+ADD CONSTRAINT\s+"([^"]+)"\s+FOREIGN KEY\s+\([^)]+\)\s+REFERENCES\s+"([^"]+)"\."([^"]+)"/gi,
    )) {
      foreignKeys.push({
        sourceSchema: match[1],
        sourceTable: match[2],
        name: match[3],
        targetSchema: match[4],
        targetTable: match[5],
      });
    }
  }

  return { files, tables, foreignKeys, combinedSql };
}

describe('checkDatabaseOwnership', () => {
  it('passes when tables match the 52-table ownership map and no FK crosses schemas', () => {
    const tables = allExpectedTables();
    assert.equal(tables.length, 52);

    const result = checkDatabaseOwnership({
      tables,
      foreignKeys: [
        {
          name: 'partner_memberships_business_partner_id_business_partners_id_fk',
          sourceSchema: 'partners',
          sourceTable: 'partner_memberships',
          targetSchema: 'partners',
          targetTable: 'business_partners',
        },
      ],
    });

    assert.equal(result.ok, true);
    assert.equal(formatOwnershipReport(result), '');
  });

  it('fails on a missing table', () => {
    const tables = allExpectedTables().filter(
      (t) => !(t.schema === 'orders' && t.table === 'order_notes'),
    );
    const result = checkDatabaseOwnership({ tables, foreignKeys: [] });

    assert.equal(result.ok, false);
    assert.deepEqual(result.missingTables, [{ schema: 'orders', table: 'order_notes' }]);
    assert.match(formatOwnershipReport(result), /MISSING TABLE: orders\.order_notes/);
  });

  it('fails on an extra table', () => {
    const tables = [...allExpectedTables(), { schema: 'system', table: 'stray_table' }];
    const result = checkDatabaseOwnership({ tables, foreignKeys: [] });

    assert.equal(result.ok, false);
    assert.deepEqual(result.extraTables, [{ schema: 'system', table: 'stray_table' }]);
    assert.match(formatOwnershipReport(result), /EXTRA TABLE: system\.stray_table/);
  });

  it('fails on a misplaced table', () => {
    const tables = allExpectedTables().map((t) =>
      t.table === 'orders' ? { schema: 'catalog', table: 'orders' } : t,
    );
    const result = checkDatabaseOwnership({ tables, foreignKeys: [] });

    assert.equal(result.ok, false);
    assert.deepEqual(result.misplacedTables, [
      { table: 'orders', expectedSchema: 'orders', actualSchema: 'catalog' },
    ]);
    assert.equal(result.missingTables.length, 0);
    assert.match(
      formatOwnershipReport(result),
      /MISPLACED TABLE: orders found in "catalog", expected "orders"/,
    );
  });

  it('fails on a cross-schema foreign key', () => {
    const tables = allExpectedTables();
    const result = checkDatabaseOwnership({
      tables,
      foreignKeys: [
        {
          name: 'order_items_product_id_products_id_fk',
          sourceSchema: 'orders',
          sourceTable: 'order_items',
          targetSchema: 'catalog',
          targetTable: 'products',
        },
      ],
    });

    assert.equal(result.ok, false);
    assert.equal(result.crossSchemaForeignKeys.length, 1);
    assert.match(
      formatOwnershipReport(result),
      /CROSS-SCHEMA FK: order_items_product_id_products_id_fk \(orders\.order_items -> catalog\.products\)/,
    );
  });
});

describe('db/migrations baselines', () => {
  it('contains one baseline SQL file per target schema (9 total)', () => {
    const { files } = parseMigrationsSql();
    assert.deepEqual(files, [
      '0000_identity_baseline.sql',
      '0001_catalog_baseline.sql',
      '0002_orders_baseline.sql',
      '0003_pricing_baseline.sql',
      '0004_payments_baseline.sql',
      '0005_inventory_baseline.sql',
      '0006_partners_baseline.sql',
      '0007_school_lists_baseline.sql',
      '0008_platform_baseline.sql',
    ]);
  });

  it('matches the 52-table ownership map with zero cross-schema foreign keys', () => {
    const { tables, foreignKeys } = parseMigrationsSql();
    const result = checkDatabaseOwnership({ tables, foreignKeys });
    assert.equal(result.ok, true, formatOwnershipReport(result));
  });

  it('carries over all 6 protective functions and triggers without dead FK-blanking branches', () => {
    const { combinedSql } = parseMigrationsSql();

    const expectedObjects = [
      /CREATE (?:OR REPLACE )?FUNCTION "partners"\."reject_partner_access_history_change"\(\)/,
      /CREATE TRIGGER "partner_access_history_append_only"/,
      /CREATE (?:OR REPLACE )?FUNCTION "school_lists"\."freeze_supply_list"\(\)/,
      /CREATE TRIGGER "freeze_supply_list"/,
      /CREATE (?:OR REPLACE )?FUNCTION "school_lists"\."freeze_supply_list_item"\(\)/,
      /CREATE TRIGGER "freeze_supply_list_item"/,
      /CREATE (?:OR REPLACE )?FUNCTION "inventory"\."stock_reservation_immutable"\(\)/,
      /CREATE TRIGGER "stock_reservation_immutable"/,
      /CREATE (?:OR REPLACE )?FUNCTION "orders"\."freeze_order_snapshots"\(\)/,
      /CREATE TRIGGER "freeze_order_snapshots"/,
      /CREATE (?:OR REPLACE )?FUNCTION "orders"\."freeze_order_items"\(\)/,
      /CREATE TRIGGER "freeze_order_items"/,
    ];

    for (const pattern of expectedObjects) {
      assert.match(combinedSql, pattern, `Missing required SQL object: ${pattern}`);
    }

    assert.equal(
      combinedSql.includes('pg_trigger_depth()'),
      false,
      'Dead pg_trigger_depth() FK-blanking branches must be removed from order triggers',
    );
  });
});
