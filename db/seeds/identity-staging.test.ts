import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveSeedPassword, seedIdentity } from './identity';
import type { Db } from '../src/connection';

const dataDir = fileURLToPath(new URL('./data', import.meta.url));

describe('staging seed password guard and synthetic contact data', () => {
  it('refuses unset or unknown APP_ENV instead of falling back to password123', () => {
    const user = { id: 1, email: 'admin@example.com', portalRole: 'staff' };

    expect(() => resolveSeedPassword(user, undefined, 'super-secret-staging-pass')).toThrow(
      /APP_ENV/,
    );
    expect(() => resolveSeedPassword(user, 'qa', 'super-secret-staging-pass')).toThrow(/APP_ENV/);
  });

  it('throws on staging and production when STAGING_SEED_STAFF_PASSWORD is missing or blank for staff', () => {
    const user = { id: 1, email: 'admin@example.com', portalRole: 'staff' };

    expect(() => resolveSeedPassword(user, 'staging', undefined)).toThrow(
      /STAGING_SEED_STAFF_PASSWORD/,
    );
    expect(() => resolveSeedPassword(user, 'staging', '   ')).toThrow(
      /STAGING_SEED_STAFF_PASSWORD/,
    );
    expect(() => resolveSeedPassword(user, 'production', undefined)).toThrow(
      /STAGING_SEED_STAFF_PASSWORD/,
    );
    expect(() => resolveSeedPassword(user, 'production', '   ')).toThrow(
      /STAGING_SEED_STAFF_PASSWORD/,
    );
  });

  it('uses STAGING_SEED_STAFF_PASSWORD only for staff on staging and production with no fixture fallback', () => {
    const staffUser = {
      id: 1,
      email: 'admin@example.com',
      portalRole: 'staff',
      password: 'fixture-password-ignored',
    };

    expect(resolveSeedPassword(staffUser, 'staging', 'super-secret-staging-pass')).toBe(
      'super-secret-staging-pass',
    );
    expect(resolveSeedPassword(staffUser, 'production', 'super-secret-prod-pass')).toBe(
      'super-secret-prod-pass',
    );
  });

  it('generates unique random non-guessable passwords for customer accounts outside local', () => {
    const customer = {
      id: 2,
      email: 'user@example.com',
      portalRole: 'customer',
      password: 'fixture-password-ignored',
    };
    const staffSecret = 'super-secret-staging-pass';

    const first = resolveSeedPassword(customer, 'staging', staffSecret);
    const second = resolveSeedPassword(customer, 'staging', staffSecret);
    const prod = resolveSeedPassword(customer, 'production', staffSecret);

    for (const pw of [first, second, prod]) {
      expect(pw).not.toBe(staffSecret);
      expect(pw).not.toBe('password123');
      expect(pw).not.toBe('fixture-password-ignored');
      expect(pw.length).toBeGreaterThanOrEqual(32);
    }
    expect(first).not.toBe(second);
  });

  it('keeps local default password behavior only when APP_ENV is local', () => {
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

  it('fails seedIdentity before any DB write on unset, staging, or production without secret', async () => {
    const fakeDb = {
      insert() {
        throw new Error('DB insert should not have been called');
      },
    } as unknown as Db;

    await expect(seedIdentity(fakeDb, { appEnv: undefined })).rejects.toThrow(/APP_ENV/);
    await expect(
      seedIdentity(fakeDb, { appEnv: 'staging', stagingSeedStaffPassword: '' }),
    ).rejects.toThrow(/STAGING_SEED_STAFF_PASSWORD/);
    await expect(
      seedIdentity(fakeDb, { appEnv: 'production', stagingSeedStaffPassword: '   ' }),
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
