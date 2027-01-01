import env from '@findeg/env/database';
import { db, connection } from './src/connection.ts';
import * as seeds from './seeds/index.ts';
import {
  synchronizeSeedSequences,
  truncateTables,
  writeSyntheticDataMarker,
} from './seeds/helpers/index.ts';
import process from 'process';

if (!env.DB_SEEDING) {
  throw new Error("You must set DB_SEEDING to 'true' when running seeds.");
}

/**
 * Replace managed seed data, synchronize its sequences, and close the database connection.
 * Attempts to close the connection even if seeding fails; seed and cleanup errors reject
 * the promise for the entry point to report with exit code 1.
 */
async function main() {
  console.log('🌱 Starting Database Seed Process...');
  const startedAt = Date.now();

  try {
    // 1. Truncate all tables securely
    await truncateTables(db);

    // Domains
    await seeds.seedIdentity(db);
    await seeds.seedCatalog(db);
    await seeds.seedSales(db);
    await seeds.seedInventory(db);
    await seeds.seedSystem(db);
    await synchronizeSeedSequences(db);
    await writeSyntheticDataMarker(db, env.APP_ENV);

    const duration = Date.now() - startedAt;
    console.log(`🎉 Seeding completed successfully in ${duration}ms!`);
  } finally {
    // Ensure postgres connection terminates so the terminal script finishes
    await connection.end();
  }
}

main().catch((error) => {
  console.error('❌ Seeding failed:', error);
  process.exitCode = 1;
});
