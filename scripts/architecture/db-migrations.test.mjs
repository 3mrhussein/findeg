import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkDatabaseIntegrity } from '../../db/check-integrity.mjs';
import {
  stageTempDbWorkspace,
  verifyDrizzleCheck,
  verifyZeroMigrationDrift,
} from './db-migrations.mjs';
import { withMigratedDatabase } from './postgres-helpers.mjs';

test('drizzle-kit check, clean fresh-DB apply, and zero-drift check pass on db/migrations/', async () => {
  await withMigratedDatabase(async ({ databaseUrl, sql }) => {
    const checkResult = verifyDrizzleCheck({ databaseUrl });
    assert.equal(checkResult.status, 0, checkResult.output);

    const integrity = await checkDatabaseIntegrity(sql);
    assert.equal(integrity.ok, true, JSON.stringify(integrity.violations, null, 2));

    const driftResult = verifyZeroMigrationDrift({ databaseUrl });
    assert.match(driftResult.output, /no schema changes/i);
  });
});

test('drizzle-kit check fails closed on a broken meta/_journal.json', () => {
  const staged = stageTempDbWorkspace();
  try {
    const journalPath = join(staged.migrationsCopy, 'meta/_journal.json');
    writeFileSync(journalPath, '{ broken json');

    assert.throws(
      () =>
        verifyDrizzleCheck({
          cwd: staged.tmpDir,
          configPath: './drizzle.config.ts',
          databaseUrl: 'postgres://unused:unused@127.0.0.1:5432/unused',
        }),
      /drizzle-kit check failed/i,
    );
  } finally {
    staged.cleanup();
  }
});

test('drizzle-kit check fails closed on missing snapshot referenced by meta/_journal.json', () => {
  const staged = stageTempDbWorkspace();
  try {
    const journalPath = join(staged.migrationsCopy, 'meta/_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
    journal.entries.push({
      idx: 1,
      version: '7',
      when: journal.entries[0].when + 1000,
      tag: '0001_missing_migration_file',
      breakpoints: true,
    });
    writeFileSync(journalPath, JSON.stringify(journal, null, 2));

    // Confirm drizzle-kit check alone misses journal entries without snapshot files
    // vs. corrupt/out-of-order entries, so verifyDrizzleCheck should reject missing files too.
    assert.throws(
      () =>
        verifyDrizzleCheck({
          cwd: staged.tmpDir,
          configPath: './drizzle.config.ts',
          databaseUrl: 'postgres://unused:unused@127.0.0.1:5432/unused',
        }),
      /drizzle-kit check failed|missing.*snapshot|missing.*sql/i,
    );
  } finally {
    staged.cleanup();
  }
});

test('zero-drift check fails closed when TS schema adds an un-migrated column', () => {
  assert.throws(
    () =>
      verifyZeroMigrationDrift({
        databaseUrl: 'postgres://unused:unused@127.0.0.1:5432/unused',
        mutateStagedWorkspace(staged) {
          const filePath = join(staged.schemaCopy, 'payments/payment-methods.ts');
          const source = readFileSync(filePath, 'utf8');
          const updated = source.replace(
            "displayLabel: text('display_label'),",
            "displayLabel: text('display_label'),\n    seededDriftColumn: text('seeded_drift_column'),",
          );
          assert.notEqual(updated, source, 'expected fixture anchor to match payment-methods.ts');
          writeFileSync(filePath, updated);
        },
      }),
    /Schema drift detected.*0001_.*\.sql/s,
  );
});
