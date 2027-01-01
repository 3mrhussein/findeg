import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  EXPECTED_SCHEMA_COUNT,
  EXPECTED_TABLE_COUNT,
  checkDatabaseIntegrity,
} from '../../db/check-integrity.mjs';
import { withMigratedDatabase } from './postgres-helpers.mjs';

const dbDir = fileURLToPath(new URL('../../db', import.meta.url));
const checkIntegrityScript = fileURLToPath(
  new URL('../../db/check-integrity.mjs', import.meta.url),
);

function runCli(databaseUrl) {
  return spawnSync(process.execPath, [checkIntegrityScript], {
    cwd: dbDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: 'utf8',
    timeout: 30_000,
  });
}

test('db:check-integrity passes on a fresh migrated Postgres 16 database', async () => {
  await withMigratedDatabase(async ({ sql, databaseUrl }) => {
    const result = await checkDatabaseIntegrity(sql);
    assert.equal(result.ok, true, JSON.stringify(result.violations, null, 2));
    assert.equal(result.schemaCount, 9);
    assert.equal(result.expectedTableCount, 55);
    assert.equal(result.actualTableCount, EXPECTED_TABLE_COUNT);
    assert.equal(result.schemaCount, EXPECTED_SCHEMA_COUNT);
    assert.ok(result.crossSchemaFkCount > 0, 'expected cross-schema RESTRICT FKs to be present');

    const cli = runCli(databaseUrl);
    assert.equal(cli.status, 0, cli.stdout + cli.stderr);
    assert.match(cli.stdout, /55 tables across 9 schemas/);
  });
});

test('db:check-integrity fails on missing, extra, and misplaced tables', async () => {
  await withMigratedDatabase(async ({ sql, databaseUrl }) => {
    await sql.unsafe('CREATE TABLE public.stray_table (id int primary key)');
    const extraResult = await checkDatabaseIntegrity(sql);
    assert.equal(extraResult.ok, false);
    assert.ok(
      extraResult.violations.some(
        (v) => v.kind === 'extra_table' && v.message.includes('public.stray_table'),
      ),
      JSON.stringify(extraResult.violations),
    );
    await sql.unsafe('DROP TABLE public.stray_table');

    await sql.unsafe('DROP TABLE payments.payment_methods');
    const missingResult = await checkDatabaseIntegrity(sql);
    assert.equal(missingResult.ok, false);
    assert.ok(
      missingResult.violations.some(
        (v) => v.kind === 'missing_table' && v.message.includes('payments.payment_methods'),
      ),
      JSON.stringify(missingResult.violations),
    );

    await sql.unsafe('CREATE TABLE public.payment_methods (id int primary key)');
    const misplacedResult = await checkDatabaseIntegrity(sql);
    assert.equal(misplacedResult.ok, false);
    assert.ok(
      misplacedResult.violations.some(
        (v) => v.kind === 'misplaced_table' && v.message.includes('public.payment_methods'),
      ),
      JSON.stringify(misplacedResult.violations),
    );

    const cli = runCli(databaseUrl);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stderr, /misplaced_table/);
  });
});

test('db:check-integrity fails on cross-schema CASCADE, SET NULL, SET DEFAULT, and NO ACTION FKs', async () => {
  for (const [actionSql, expectedLabel] of [
    ['ON DELETE CASCADE', 'CASCADE'],
    ['ON DELETE SET NULL', 'SET NULL'],
    ['ON DELETE SET DEFAULT', 'SET DEFAULT'],
    ['ON DELETE NO ACTION', 'NO ACTION'],
  ]) {
    await withMigratedDatabase(async ({ sql, databaseUrl }) => {
      await sql.unsafe('ALTER TABLE payments.payment_methods ADD COLUMN test_order_id int');
      await sql.unsafe(
        `ALTER TABLE payments.payment_methods
         ADD CONSTRAINT fk_seeded_bad_action
         FOREIGN KEY (test_order_id) REFERENCES orders.orders(id) ${actionSql}`,
      );

      const result = await checkDatabaseIntegrity(sql);
      assert.equal(result.ok, false);
      assert.ok(
        result.violations.some(
          (v) =>
            v.kind === 'cross_schema_fk_action' &&
            v.message.includes(expectedLabel) &&
            v.message.includes('RESTRICT'),
        ),
        JSON.stringify(result.violations),
      );

      const cli = runCli(databaseUrl);
      assert.notEqual(cli.status, 0);
      assert.match(cli.stderr, new RegExp(expectedLabel));
    });
  }
});

test('db:check-integrity fails on an outgoing platform FK even when ON DELETE RESTRICT', async () => {
  await withMigratedDatabase(async ({ sql, databaseUrl }) => {
    await sql.unsafe('ALTER TABLE platform.audit_log ADD COLUMN test_user_id int');
    await sql.unsafe(
      `ALTER TABLE platform.audit_log
       ADD CONSTRAINT fk_seeded_platform_outgoing
       FOREIGN KEY (test_user_id) REFERENCES identity.users(id) ON DELETE RESTRICT`,
    );

    const result = await checkDatabaseIntegrity(sql);
    assert.equal(result.ok, false);
    assert.ok(
      result.violations.some(
        (v) => v.kind === 'platform_outgoing_fk' && v.message.includes('platform.audit_log'),
      ),
      JSON.stringify(result.violations),
    );

    const cli = runCli(databaseUrl);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stderr, /platform_outgoing_fk/);
  });
});

test('db:check-integrity fails on an outgoing catalog FK even when ON DELETE RESTRICT', async () => {
  await withMigratedDatabase(async ({ sql, databaseUrl }) => {
    await sql.unsafe('ALTER TABLE catalog.brands ADD COLUMN test_user_id int');
    await sql.unsafe(
      `ALTER TABLE catalog.brands
       ADD CONSTRAINT fk_seeded_catalog_outgoing
       FOREIGN KEY (test_user_id) REFERENCES identity.users(id) ON DELETE RESTRICT`,
    );

    const result = await checkDatabaseIntegrity(sql);
    assert.equal(result.ok, false);
    assert.ok(
      result.violations.some(
        (v) => v.kind === 'catalog_outgoing_fk' && v.message.includes('catalog.brands'),
      ),
      JSON.stringify(result.violations),
    );

    const cli = runCli(databaseUrl);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stderr, /catalog_outgoing_fk/);
  });
});

test('db:check-integrity fails on a schema-level FK cycle', async () => {
  await withMigratedDatabase(async ({ sql, databaseUrl }) => {
    // partners.partner_memberships -> identity.users already exists; adding identity -> partners closes the cycle.
    await sql.unsafe('ALTER TABLE identity.users ADD COLUMN test_partner_id int');
    await sql.unsafe(
      `ALTER TABLE identity.users
       ADD CONSTRAINT fk_seeded_schema_cycle
       FOREIGN KEY (test_partner_id) REFERENCES partners.business_partners(id) ON DELETE RESTRICT`,
    );

    const result = await checkDatabaseIntegrity(sql);
    assert.equal(result.ok, false);
    assert.ok(
      result.violations.some(
        (v) =>
          v.kind === 'schema_fk_cycle' &&
          v.message.includes('partners') &&
          v.message.includes('identity'),
      ),
      JSON.stringify(result.violations),
    );

    const cli = runCli(databaseUrl);
    assert.notEqual(cli.status, 0);
    assert.match(cli.stderr, /schema_fk_cycle/);
  });
});
