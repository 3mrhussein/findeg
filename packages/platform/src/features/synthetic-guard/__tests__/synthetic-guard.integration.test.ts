import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { syntheticDataMarker } from '@findeg/db/schema/platform';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';
import { assertSyntheticDataMarker } from '../index';

describe('assertSyntheticDataMarker (Postgres 16)', () => {
  let testDb: TestDatabase;

  beforeAll(() => {
    testDb = connectToTestDatabase();
  });

  afterAll(async () => {
    await testDb.close();
  });

  beforeEach(async () => {
    await testDb.db.delete(syntheticDataMarker);
  });

  it('refuses staging startup when the marker table has no row', async () => {
    await expect(assertSyntheticDataMarker(testDb.db, 'staging')).rejects.toThrow(
      /platform\.synthetic_data_marker/,
    );
  });

  it('refuses staging startup when the marker row is marked local instead of staging', async () => {
    await testDb.db.insert(syntheticDataMarker).values({
      id: 1,
      appEnv: 'local',
      seedVersion: 'phase-3',
    });

    await expect(assertSyntheticDataMarker(testDb.db, 'staging')).rejects.toThrow(
      /platform\.synthetic_data_marker/,
    );
  });

  it('allows staging startup when the singleton staging marker row is present', async () => {
    await testDb.db.insert(syntheticDataMarker).values({
      id: 1,
      appEnv: 'staging',
      seedVersion: 'phase-3',
    });

    await expect(assertSyntheticDataMarker(testDb.db, 'staging')).resolves.toBeUndefined();
  });

  it('no-ops in local mode even without a marker row', async () => {
    await expect(assertSyntheticDataMarker(testDb.db, 'local')).resolves.toBeUndefined();
  });
});
