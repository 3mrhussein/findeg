import { createRequire } from 'node:module';

export interface ReadOnlySqlClient {
  <T extends Record<string, unknown> = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: readonly unknown[]
  ): Promise<T[]>;
  end(options?: { timeout?: number }): Promise<void>;
}

const dbRequire = createRequire(new URL('../db/package.json', import.meta.url));
const createPostgres = dbRequire('postgres') as (
  url: string,
  options: Record<string, unknown>,
) => ReadOnlySqlClient;

export function resolveReadOnlyDatabaseUrl(): string {
  const url = process.env.STAGING_READONLY_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'Missing database URL for Playwright read-only checks. Set STAGING_READONLY_DATABASE_URL or DATABASE_URL.',
    );
  }
  return url;
}

/**
 * Opens a Postgres client forced into `default_transaction_read_only = on` so E2E
 * verification can only execute SELECT statements.
 */
export function openReadOnlyDb(): ReadOnlySqlClient {
  return createPostgres(resolveReadOnlyDatabaseUrl(), {
    max: 1,
    onnotice: () => {},
    connection: {
      default_transaction_read_only: 'on',
    },
  });
}

export function resolveStorefrontUrl(): string {
  return (process.env.STAGING_STOREFRONT_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
}

export function resolveDashboardUrl(): string {
  return (process.env.STAGING_DASHBOARD_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
}

export function resolveStaffCredentials(): { email: string; password: string } {
  const email = process.env.STAGING_SEED_STAFF_EMAIL || 'admin@example.com';
  if (process.env.APP_ENV === 'staging' || process.env.STAGING_BASIC_AUTH_PASSWORD) {
    const stagingPassword = process.env.STAGING_SEED_STAFF_PASSWORD;
    if (!stagingPassword) {
      throw new Error('STAGING_SEED_STAFF_PASSWORD is required when targeting staging.');
    }
    return { email, password: stagingPassword };
  }
  return { email, password: process.env.STAGING_SEED_STAFF_PASSWORD || 'password123' };
}

export async function waitForCondition<T>(
  check: () => Promise<T | null | undefined>,
  options: { timeoutMs?: number; intervalMs?: number; description: string },
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 20_000;
  const intervalMs = options.intervalMs ?? 250;
  const deadline = Date.now() + timeoutMs;

  let lastValue: unknown;
  while (Date.now() < deadline) {
    lastValue = await check();
    if (lastValue !== null && lastValue !== undefined) {
      return lastValue as T;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ${options.description} (last=${JSON.stringify(lastValue)})`,
  );
}
