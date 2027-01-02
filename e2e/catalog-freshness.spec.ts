import { expect, test } from '@playwright/test';
import { openReadOnlyDb, resolveDashboardUrl, resolveStorefrontUrl } from './db';

interface ProductPriceRow {
  [key: string]: unknown;
  product_id: number;
  slug: string;
  sku: string;
  base_price: string;
}

test('catalog freshness: dashboard price edit reaches storefront within 10s and persists after storefront restart', async ({
  page,
  context,
}) => {
  const storefrontUrl = resolveStorefrontUrl();
  const dashboardUrl = resolveDashboardUrl();
  const staffPassword = process.env.STAGING_SEED_STAFF_PASSWORD || 'password123';
  const restartUrl = process.env.STOREFRONT_RESTART_URL;
  const restartToken = process.env.STOREFRONT_RESTART_TOKEN;

  const db = openReadOnlyDb();
  let target: { productId: number; slug: string; sku: string; oldPrice: number; newPrice: number };

  try {
    const rows = await db<ProductPriceRow>`
      select p.id as product_id, p.slug, v.sku, v.base_price::text as base_price
      from catalog.products p
      inner join catalog.product_variants v on v.product_id = p.id
      where p.is_active = true
        and v.is_active = true
        and v.is_default = true
      order by p.id asc
      limit 1
    `;
    expect(rows.length, 'expected at least one active product with active default variant').toBe(1);
    const oldPrice = Math.round(Number(rows[0]!.base_price));
    const newPrice = Math.max(1, Math.floor(Number(rows[0]!.base_price)) - 5);
    target = {
      productId: Number(rows[0]!.product_id),
      slug: String(rows[0]!.slug),
      sku: String(rows[0]!.sku),
      oldPrice,
      newPrice,
    };
  } finally {
    await db.end({ timeout: 5 });
  }

  const pdpUrl = `${storefrontUrl}/en/shop/products/${target.slug}`;

  // 1. Prime storefront PDP before editing so we observe real cache invalidation.
  const initialRes = await page.goto(pdpUrl, { waitUntil: 'domcontentloaded' });
  expect(initialRes?.status()).toBe(200);
  await expect(page.locator('body')).toContainText(String(target.oldPrice));

  // 2. Sign in to dashboard and update the product's default variant price.
  const dashPage = await context.newPage();
  await dashPage.goto(`${dashboardUrl}/en/login`, { waitUntil: 'domcontentloaded' });
  await dashPage.getByLabel(/email/i).fill('admin@example.com');
  await dashPage.getByLabel(/password/i).fill(staffPassword);
  await dashPage.getByRole('button', { name: /sign in|login/i }).click();
  await dashPage.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 15_000 });

  await dashPage.goto(`${dashboardUrl}/en/products/${String(target.productId)}/edit`, {
    waitUntil: 'domcontentloaded',
  });

  // Open the Variants tab (rendered as a navigation button) and expand the default variant row.
  await dashPage.getByRole('button', { name: 'Variants', exact: true }).click();
  await dashPage.getByText(target.sku, { exact: true }).click();

  const priceInput = dashPage.locator('input[name="variants.0.basePrice"]').first();
  await expect(priceInput).toBeVisible({ timeout: 15_000 });
  await priceInput.fill(String(target.newPrice));

  await dashPage.getByRole('button', { name: /publish product/i }).click();

  // Wait for the server action to persist the new price to Postgres (distinguishes save vs cache issues).
  await expect
    .poll(
      async () => {
        const checkDb = openReadOnlyDb();
        try {
          const rows = await checkDb<{ [key: string]: unknown; base_price: string }>`
            select base_price::text as base_price
            from catalog.product_variants
            where product_id = ${target.productId} and is_default = true
            limit 1
          `;
          return Math.floor(Number(rows[0]?.base_price ?? -1));
        } finally {
          await checkDb.end({ timeout: 5 });
        }
      },
      { timeout: 10_000, intervals: [500, 500, 1_000] },
    )
    .toBe(target.newPrice);
  await dashPage.close();

  // 3. Poll storefront PDP — updated price MUST appear within 10 seconds!
  await expect
    .poll(
      async () => {
        await page.goto(pdpUrl, { waitUntil: 'domcontentloaded' });
        const text = (await page.locator('body').textContent()) ?? '';
        return text.includes(String(target.newPrice));
      },
      { timeout: 10_000, intervals: [500, 1_000, 1_000] },
    )
    .toBe(true);

  // 4. Restart standalone storefront process and verify the updated price still renders.
  if (restartUrl && restartToken) {
    const restartRes = await fetch(restartUrl, {
      method: 'POST',
      headers: { 'x-control-token': restartToken },
    });
    expect(restartRes.status, 'expected storefront restart helper to succeed').toBe(200);

    await page.goto(pdpUrl, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).toContainText(String(target.newPrice), { timeout: 10_000 });
  }
});
