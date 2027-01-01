import { expect, test } from '@playwright/test';
import { openReadOnlyDb, resolveDashboardUrl, resolveStorefrontUrl } from './db';

interface ProductSlugRow {
  [key: string]: unknown;
  slug: string;
}

test('bilingual browse smoke: home, shop/category listing, and product detail load cleanly in /ar and /en with hreflang', async ({
  page,
}) => {
  const storefrontUrl = resolveStorefrontUrl();
  const db = openReadOnlyDb();
  let productSlug = '';

  try {
    const rows = await db<ProductSlugRow>`
      select slug
      from catalog.products
      where is_active = true
      order by id asc
      limit 1
    `;
    expect(rows.length, 'expected at least one active seeded product').toBe(1);
    productSlug = String(rows[0]!.slug);
  } finally {
    await db.end({ timeout: 5 });
  }

  const pageErrors: string[] = [];
  page.on('pageerror', (error) => {
    pageErrors.push(`${page.url()}: ${error.message}`);
  });

  const paths = ['/', '/shop', '/categories', `/shop/products/${productSlug}`];

  for (const locale of ['ar', 'en'] as const) {
    const expectedDir = locale === 'ar' ? 'rtl' : 'ltr';
    for (const routePath of paths) {
      const targetUrl = `${storefrontUrl}/${locale}${routePath === '/' ? '' : routePath}`;
      const response = await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
      expect(response?.status(), `expected HTTP 200 for ${targetUrl}`).toBe(200);
      await expect(page.locator('html')).toHaveAttribute('dir', expectedDir);
      await expect(page.locator('link[rel="alternate"][hreflang="ar"]')).toHaveCount(1);
      await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveCount(1);
    }
  }

  expect(pageErrors, `unexpected uncaught page errors: ${pageErrors.join('\n')}`).toEqual([]);
});

test('staging access controls: 401 without Basic Auth, /api/health exempt, X-Robots-Tag noindex, and staging banner visible', async ({
  page,
}) => {
  const basicAuthPassword = process.env.STAGING_BASIC_AUTH_PASSWORD;
  test.skip(!basicAuthPassword, 'STAGING_BASIC_AUTH_PASSWORD is not set (non-staging mode).');

  const storefrontUrl = resolveStorefrontUrl();
  const dashboardUrl = resolveDashboardUrl();
  for (const baseUrl of [storefrontUrl, dashboardUrl]) {
    // Use native fetch so Playwright's configured httpCredentials are never attached.
    const protectedResponse = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    expect(protectedResponse.status, `expected 401 for unauthenticated ${baseUrl}/`).toBe(401);
    expect(protectedResponse.headers.get('x-robots-tag') ?? '').toContain('noindex');

    const healthResponse = await fetch(`${baseUrl}/api/health`);
    expect(healthResponse.status, `expected 200 for ${baseUrl}/api/health`).toBe(200);
    expect(healthResponse.headers.get('x-robots-tag') ?? '').toContain('noindex');
  }

  for (const url of [`${storefrontUrl}/en`, `${dashboardUrl}/en/login`]) {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    expect(response?.status(), `expected 200 for authenticated ${url}`).toBe(200);
    expect(response?.headers()['x-robots-tag'] ?? '').toContain('noindex');
    await expect(page.getByTestId('staging-banner')).toBeVisible();
  }
});
