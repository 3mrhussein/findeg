import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveSeedPassword, seedIdentity } from './identity';
import type { Db } from '../src/connection';

const dataDir = fileURLToPath(new URL('./data', import.meta.url));

describe('staging seed password guard and synthetic contact data', () => {
  it('throws when APP_ENV is staging and STAGING_SEED_STAFF_PASSWORD is missing or blank', () => {
    const user = { id: 1, email: 'admin@example.com', portalRole: 'staff' };

    expect(() => resolveSeedPassword(user, 'staging', undefined)).toThrow(
      /STAGING_SEED_STAFF_PASSWORD/,
    );
    expect(() => resolveSeedPassword(user, 'staging', '   ')).toThrow(
      /STAGING_SEED_STAFF_PASSWORD/,
    );
  });

  it('uses STAGING_SEED_STAFF_PASSWORD on staging with no fallback to fixture password', () => {
    const user = {
      id: 1,
      email: 'admin@example.com',
      portalRole: 'staff',
      password: 'fixture-password-ignored',
    };

    expect(resolveSeedPassword(user, 'staging', 'super-secret-staging-pass')).toBe(
      'super-secret-staging-pass',
    );
  });

  it('keeps local default password behavior outside staging', () => {
    expect(resolveSeedPassword({ id: 1, email: 'admin@example.com' }, 'local', undefined)).toBe(
      'password123',
    );
    expect(
      resolveSeedPassword(
        { id: 1, email: 'admin@example.com', password: 'custom-local' },
        'local',
        undefined,
      ),
    ).toBe('custom-local');
  });

  it('fails seedIdentity before any DB write when APP_ENV is staging without secret', async () => {
    const fakeDb = {
      insert() {
        throw new Error('DB insert should not have been called');
      },
    } as unknown as Db;

    await expect(
      seedIdentity(fakeDb, { appEnv: 'staging', stagingSeedStaffPassword: '' }),
    ).rejects.toThrow(/STAGING_SEED_STAFF_PASSWORD/);
  });

  it('uses RFC-2606 example.com emails and synthetic phone numbers in seed JSON fixtures', () => {
    const users = readFileSync(join(dataDir, 'users.json'), 'utf8');
    const authAccounts = readFileSync(join(dataDir, 'auth_accounts.json'), 'utf8');
    const addresses = readFileSync(join(dataDir, 'addresses.json'), 'utf8');

    expect(users).not.toMatch(/@findeg\.com/);
    expect(users).not.toMatch(/01015515615/);
    expect(authAccounts).not.toMatch(/@findeg\.com/);
    expect(addresses).not.toMatch(/0123456789/);
    expect(users).toMatch(/@example\.com/);
    expect(users).toMatch(/\+201000000001/);
  });
});
