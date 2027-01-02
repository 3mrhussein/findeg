import { describe, expect, it } from 'vitest';
import { backendOnlyDatabase, publicUrls, setEnvironment, useIsolatedEnvironment } from './helpers';

describe('backend environment', () => {
  useIsolatedEnvironment();

  it('loads with only the settings every backend process needs', async () => {
    setEnvironment({ DATABASE_URL: backendOnlyDatabase, ...publicUrls });

    const { env } = await import('../backend');

    expect(env.DATABASE_URL).toBe(backendOnlyDatabase);
    expect(env.NODE_ENV).toBe('development');
    expect(env.APP_ENV).toBe('local');
    expect(env.EMAIL_FROM).toBe('no-reply@findeg.com');
    expect(env.EMAIL_FROM_NAME).toBe('Findeg');
    expect(env.JWT_SECRET).toBeUndefined();
    expect(env.STAGING_BASIC_AUTH_PASSWORD).toBeUndefined();
    expect(env.STAGING_SEED_STAFF_PASSWORD).toBeUndefined();
    expect(env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY).toBeUndefined();
    expect(env.SERVER_ACTIONS_ALLOWED_ORIGINS).toBeUndefined();
    expect(env.STOREFRONT_INTERNAL_URL).toBeUndefined();
    expect(env.REVALIDATE_SECRET.length).toBeGreaterThanOrEqual(32);
  });

  it('rejects unsupported APP_ENV values', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      APP_ENV: 'qa',
    });

    await expect(import('../backend')).rejects.toThrow(/APP_ENV/);
  });

  it('requires STAGING_BASIC_AUTH_PASSWORD when APP_ENV is staging', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      APP_ENV: 'staging',
      CHECKOUT_QUOTE_SECRET: 'q'.repeat(32),
      REVALIDATE_SECRET: 'r'.repeat(32),
    });

    await expect(import('../backend')).rejects.toThrow(/STAGING_BASIC_AUTH_PASSWORD/);
  });

  it('does not require STAGING_BASIC_AUTH_PASSWORD when APP_ENV is production', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      APP_ENV: 'production',
      CHECKOUT_QUOTE_SECRET: 'q'.repeat(32),
      REVALIDATE_SECRET: 'r'.repeat(32),
    });

    const { env } = await import('../backend');

    expect(env.APP_ENV).toBe('production');
    expect(env.STAGING_BASIC_AUTH_PASSWORD).toBeUndefined();
  });

  it('reports the missing required setting by name', async () => {
    setEnvironment({ ...publicUrls });

    await expect(import('../backend')).rejects.toThrow(/DATABASE_URL/);
  });

  it('rejects a public URL that is not a URL', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      NEXT_PUBLIC_APP_URL: 'not-a-url',
      NEXT_PUBLIC_SITE_URL: publicUrls.NEXT_PUBLIC_SITE_URL,
    });

    await expect(import('../backend')).rejects.toThrow(/NEXT_PUBLIC_APP_URL/);
  });

  it('rejects an optional secret that is present but too short', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      JWT_SECRET: 'too-short',
    });

    await expect(import('../backend')).rejects.toThrow(/JWT_SECRET/);
  });

  it('accepts optional secrets at their minimum length', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      JWT_SECRET: 'j'.repeat(32),
    });

    const { env } = await import('../backend');

    expect(env.JWT_SECRET).toBe('j'.repeat(32));
  });

  it('provides a deterministic dev/test default for CHECKOUT_QUOTE_SECRET when unset locally', async () => {
    setEnvironment({ DATABASE_URL: backendOnlyDatabase, ...publicUrls });

    const { env } = await import('../backend');

    expect(env.CHECKOUT_QUOTE_SECRET).toBeDefined();
    expect(env.CHECKOUT_QUOTE_SECRET.length).toBeGreaterThanOrEqual(32);
  });

  it.each(['staging', 'production'] as const)(
    'rejects missing CHECKOUT_QUOTE_SECRET when APP_ENV is %s',
    async (appEnv) => {
      setEnvironment({
        DATABASE_URL: backendOnlyDatabase,
        ...publicUrls,
        APP_ENV: appEnv,
      });

      await expect(import('../backend')).rejects.toThrow(/CHECKOUT_QUOTE_SECRET/);
    },
  );

  it('rejects CHECKOUT_QUOTE_SECRET shorter than 32 characters', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      CHECKOUT_QUOTE_SECRET: 'too-short',
    });

    await expect(import('../backend')).rejects.toThrow(/CHECKOUT_QUOTE_SECRET/);
  });

  it('accepts CHECKOUT_QUOTE_SECRET at minimum length in staging', async () => {
    const secret = 'q'.repeat(32);
    const revalidateSecret = 'r'.repeat(32);
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      APP_ENV: 'staging',
      CHECKOUT_QUOTE_SECRET: secret,
      REVALIDATE_SECRET: revalidateSecret,
      STOREFRONT_INTERNAL_URL: 'http://127.0.0.1:3000',
      STAGING_BASIC_AUTH_PASSWORD: 'staging-password',
      STAGING_SEED_STAFF_PASSWORD: 'staff-password',
      NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: 'encryption-key',
      SERVER_ACTIONS_ALLOWED_ORIGINS: 'storefront.example.com,dashboard.example.com',
    });

    const { env } = await import('../backend');

    expect(env.CHECKOUT_QUOTE_SECRET).toBe(secret);
    expect(env.REVALIDATE_SECRET).toBe(revalidateSecret);
    expect(env.STOREFRONT_INTERNAL_URL).toBe('http://127.0.0.1:3000');
    expect(env.STAGING_BASIC_AUTH_PASSWORD).toBe('staging-password');
    expect(env.STAGING_SEED_STAFF_PASSWORD).toBe('staff-password');
    expect(env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY).toBe('encryption-key');
    expect(env.SERVER_ACTIONS_ALLOWED_ORIGINS).toBe('storefront.example.com,dashboard.example.com');
  });

  it.each(['staging', 'production'] as const)(
    'rejects missing REVALIDATE_SECRET when APP_ENV is %s',
    async (appEnv) => {
      setEnvironment({
        DATABASE_URL: backendOnlyDatabase,
        ...publicUrls,
        APP_ENV: appEnv,
        CHECKOUT_QUOTE_SECRET: 'q'.repeat(32),
        STAGING_BASIC_AUTH_PASSWORD: 'staging-password',
      });

      await expect(import('../backend')).rejects.toThrow(/REVALIDATE_SECRET/);
    },
  );

  it('rejects REVALIDATE_SECRET shorter than 32 characters', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      REVALIDATE_SECRET: 'too-short',
    });

    await expect(import('../backend')).rejects.toThrow(/REVALIDATE_SECRET/);
  });

  it('rejects invalid STOREFRONT_INTERNAL_URL', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      STOREFRONT_INTERNAL_URL: 'not-a-url',
    });

    await expect(import('../backend')).rejects.toThrow(/STOREFRONT_INTERNAL_URL/);
  });

  it('accepts MAIL_ADAPTER values resend or log and omits OUTBOX_SWEEPER_SECRET', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      MAIL_ADAPTER: 'log',
      OUTBOX_SWEEPER_SECRET: 'short',
    });

    const { env } = await import('../backend');

    expect(env.MAIL_ADAPTER).toBe('log');
    expect('OUTBOX_SWEEPER_SECRET' in env).toBe(false);
  });

  it('rejects unsupported MAIL_ADAPTER values', async () => {
    setEnvironment({
      DATABASE_URL: backendOnlyDatabase,
      ...publicUrls,
      MAIL_ADAPTER: 'smtp',
    });

    await expect(import('../backend')).rejects.toThrow(/MAIL_ADAPTER/);
  });
});
