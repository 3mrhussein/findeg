// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const handleI18nRoutingMock = vi.hoisted(() =>
  vi.fn((request: NextRequest) => {
    if (request.nextUrl.pathname === '/') {
      return NextResponse.redirect(new URL('/en', request.url));
    }
    return NextResponse.next();
  }),
);

vi.mock('next-intl/middleware', () => ({
  default: () => handleI18nRoutingMock,
}));

import { config, proxy } from './proxy';
import { GET as healthGet } from './app/api/health/route';

function basicAuthHeader(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
}

function makeMatcherRegex(pattern: string): RegExp {
  return new RegExp(`^${pattern}$`);
}

describe('storefront proxy', () => {
  const originalAppEnv = process.env.APP_ENV;
  const originalPassword = process.env.STAGING_BASIC_AUTH_PASSWORD;

  beforeEach(() => {
    delete process.env.APP_ENV;
    delete process.env.STAGING_BASIC_AUTH_PASSWORD;
  });

  afterEach(() => {
    if (originalAppEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = originalAppEnv;
    if (originalPassword === undefined) delete process.env.STAGING_BASIC_AUTH_PASSWORD;
    else process.env.STAGING_BASIC_AUTH_PASSWORD = originalPassword;
    vi.restoreAllMocks();
  });

  it('matcher covers pages, Server Action routes, and /api/* while excluding static assets', () => {
    const pattern = config.matcher.at(0);
    expect(pattern).toBeDefined();
    const regex = makeMatcherRegex(pattern ?? '');

    expect(regex.test('/en/products')).toBe(true);
    expect(regex.test('/ar/checkout')).toBe(true);
    expect(regex.test('/api/health')).toBe(true);
    expect(regex.test('/api/internal/revalidate')).toBe(true);
    expect(regex.test('/robots.txt')).toBe(true);
    expect(regex.test('/_next/static/chunks/main.js')).toBe(false);
    expect(regex.test('/_next/image')).toBe(false);
    expect(regex.test('/_vercel/insights')).toBe(false);
    expect(regex.test('/favicon.ico')).toBe(false);
    expect(regex.test('/og-image.png')).toBe(false);
  });

  it('returns 401 with WWW-Authenticate and X-Robots-Tag: noindex in staging without Basic Auth', () => {
    process.env.APP_ENV = 'staging';
    process.env.STAGING_BASIC_AUTH_PASSWORD = 'correct-staging-password';

    for (const req of [
      new NextRequest('http://localhost:3000/en/products'),
      new NextRequest('http://localhost:3000/ar/checkout', { method: 'POST' }),
      new NextRequest('http://localhost:3000/api/internal/revalidate', { method: 'POST' }),
    ]) {
      const response = proxy(req);
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toContain('Basic');
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
    }
  });

  it('fails closed in staging when STAGING_BASIC_AUTH_PASSWORD is not configured', () => {
    process.env.APP_ENV = 'staging';

    const response = proxy(
      new NextRequest('http://localhost:3000/en', {
        headers: { authorization: basicAuthHeader('tester', '') },
      }),
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('rejects wrong passwords and malformed Authorization headers in staging', () => {
    process.env.APP_ENV = 'staging';
    process.env.STAGING_BASIC_AUTH_PASSWORD = 'correct-staging-password';

    for (const header of [
      'Bearer token',
      'Basic !!!',
      basicAuthHeader('tester', 'wrong'),
      basicAuthHeader('tester', 'correct-staging-passwor'),
      basicAuthHeader('tester', 'correct-staging-password-extra'),
      basicAuthHeader('tester', 'correct-staging-password\0'),
    ]) {
      const response = proxy(
        new NextRequest('http://localhost:3000/en', {
          headers: { authorization: header },
        }),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
    }
  });

  it('exempts /api/health from Basic Auth while keeping X-Robots-Tag: noindex in staging', () => {
    process.env.APP_ENV = 'staging';
    process.env.STAGING_BASIC_AUTH_PASSWORD = 'correct-staging-password';

    const response = proxy(new NextRequest('http://localhost:3000/api/health'));
    expect(response.status).toBe(200);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('allows authorized requests in staging, attaches noindex, and keeps next-intl routing on non-API paths', () => {
    process.env.APP_ENV = 'staging';
    process.env.STAGING_BASIC_AUTH_PASSWORD = 'correct-staging-password';

    const pageResponse = proxy(
      new NextRequest('http://localhost:3000/', {
        headers: { authorization: basicAuthHeader('tester', 'correct-staging-password') },
      }),
    );
    expect(pageResponse.status).not.toBe(401);
    expect(pageResponse.headers.get('x-robots-tag')).toBe('noindex');
    expect(pageResponse.headers.get('location')).toMatch(/\/(ar|en)$/);

    const apiResponse = proxy(
      new NextRequest('http://localhost:3000/api/internal/revalidate', {
        method: 'POST',
        headers: { authorization: basicAuthHeader('tester', 'correct-staging-password') },
      }),
    );
    expect(apiResponse.status).toBe(200);
    expect(apiResponse.headers.get('x-robots-tag')).toBe('noindex');
    expect(apiResponse.headers.get('location')).toBeNull();
  });

  it('skips Basic Auth and noindex header outside staging', () => {
    process.env.APP_ENV = 'local';

    const response = proxy(new NextRequest('http://localhost:3000/en/products'));
    expect(response.status).not.toBe(401);
    expect(response.headers.get('x-robots-tag')).toBeNull();
  });

  it('serves GET /api/health with 200 JSON and staging noindex header', async () => {
    process.env.APP_ENV = 'staging';
    const stagingRes = healthGet();
    expect(stagingRes.status).toBe(200);
    expect(stagingRes.headers.get('x-robots-tag')).toBe('noindex');
    expect(await stagingRes.json()).toEqual({ status: 'ok' });

    process.env.APP_ENV = 'production';
    const prodRes = healthGet();
    expect(prodRes.status).toBe(200);
    expect(prodRes.headers.get('x-robots-tag')).toBeNull();
    expect(await prodRes.json()).toEqual({ status: 'ok' });
  });
});
