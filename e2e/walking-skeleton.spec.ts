import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  openReadOnlyDb,
  resolveDashboardUrl,
  resolveStaffCredentials,
  resolveStorefrontUrl,
  waitForCondition,
} from './db';

interface SeededProductRow {
  [key: string]: unknown;
  product_id: number;
  slug: string;
  name_en: string;
  name_ar: string;
  variant_id: number;
  warehouse_id: number;
  on_hand: number;
  reserved: number;
}

interface BalanceRow {
  [key: string]: unknown;
  warehouse_id: number;
  on_hand: number;
  reserved: number;
}

interface OrderRow {
  [key: string]: unknown;
  id: number;
  order_reference: string;
  status: string;
}

interface ReservationRow {
  [key: string]: unknown;
  order_id: number;
  variant_id: number;
  warehouse_id: number;
  quantity: number;
}

interface MovementRow {
  [key: string]: unknown;
  id: number;
}

interface SessionRow {
  [key: string]: unknown;
  id: number;
  token_hash: string;
  realm: string;
  revoked_at: Date | null;
}

interface OutboxRow {
  [key: string]: unknown;
  id: string;
  kind: string;
  status: string;
}

function toBalancesMap(
  rows: readonly BalanceRow[],
): Map<number, { onHand: number; reserved: number }> {
  return new Map(
    rows.map((row) => [
      Number(row.warehouse_id),
      { onHand: Number(row.on_hand), reserved: Number(row.reserved) },
    ]),
  );
}

test('6-step walking skeleton: bilingual PDP -> cart -> guest COD -> zero inventory diff -> staff confirm -> outbox delivered without PII', async ({
  page,
  context,
}) => {
  const storefrontUrl = resolveStorefrontUrl();
  const dashboardUrl = resolveDashboardUrl();
  const staff = resolveStaffCredentials();
  const db = openReadOnlyDb();

  const timestamp = Date.now();
  const guestEmail = `pw-skeleton-${timestamp}@example.com`;
  const guestName = 'Synthetic Test Buyer';
  const guestPhone = '+201000000099';
  const guestPhoneLocal = '01000000099';

  try {
    // Snapshot one seeded active in-stock product and its baseline inventory balances.
    const productRows = await db<SeededProductRow>`
      select
        p.id as product_id,
        p.slug,
        p.localized_name->>'en' as name_en,
        p.localized_name->>'ar' as name_ar,
        v.id as variant_id,
        ib.warehouse_id,
        ib.on_hand,
        ib.reserved
      from catalog.products p
      join catalog.product_variants v on v.product_id = p.id and v.is_active = true
      join inventory.inventory_balances ib on ib.variant_id = v.id
      join inventory.warehouses w on w.id = ib.warehouse_id and w.is_active = true
      where p.is_active = true
        and (ib.on_hand - ib.reserved) >= 3
      order by p.id asc, v.id asc, ib.warehouse_id asc
      limit 1
    `;
    const seededProduct = productRows.at(0);
    expect(seededProduct, 'expected at least one seeded active in-stock product').toBeTruthy();
    if (!seededProduct) return;

    const variantId = Number(seededProduct.variant_id);
    const baselineBalanceRows = await db<BalanceRow>`
      select warehouse_id, on_hand, reserved
      from inventory.inventory_balances
      where variant_id = ${variantId}
      order by warehouse_id asc
    `;
    const baselineBalances = toBalancesMap(baselineBalanceRows);
    const baselineTotalReserved = baselineBalanceRows.reduce(
      (sum, row) => sum + Number(row.reserved),
      0,
    );

    // Step 1: Open the product page in BOTH /ar and /en and assert bilingual content + hreflang.
    await page.goto(`${storefrontUrl}/ar/shop/products/${seededProduct.slug}`);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(seededProduct.name_ar);
    await expect(page.locator('link[rel="alternate"][hreflang="ar"]')).toHaveCount(1);
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveCount(1);

    await page.goto(`${storefrontUrl}/en/shop/products/${seededProduct.slug}`);
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(seededProduct.name_en);
    await expect(page.locator('link[rel="alternate"][hreflang="ar"]')).toHaveCount(1);
    await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveCount(1);

    // Step 2: Add the product variant to the client-held cart.
    // Scope to the primary PDP button (related products rail also renders Add to Cart buttons).
    await page
      .getByRole('button', { name: /Add to Cart/i })
      .first()
      .click();
    const cartDialog = page.getByRole('dialog');
    await expect(cartDialog).toBeVisible();
    await expect(cartDialog.getByRole('button', { name: /Proceed to Checkout/i })).toBeVisible();

    // Step 3: Navigate to checkout, fill synthetic guest details + Cairo address, and submit COD order.
    await cartDialog.getByRole('link', { name: /Proceed to Checkout/i }).click();
    await expect(page).toHaveURL(/\/en\/checkout/);
    await page.locator('#fullName').fill(guestName);
    await page.locator('#email').fill(guestEmail);
    await page.locator('#phone').fill(guestPhone);
    await page.locator('#city').fill('Cairo');
    await page.locator('#area').fill('Maadi');
    await page.locator('#street').fill('12 Synthetic Test Street');
    await page.getByRole('button', { name: /Place Order/i }).click();

    // Step 4: Assert "Order Received" heading + FE-... reference and zero inventory.* diff.
    await expect(page.getByRole('heading', { name: /Order Received/i })).toBeVisible({
      timeout: 30_000,
    });
    const bodyText = await page.locator('main').innerText();
    const refMatch = /\b(FE-[A-Z0-9]{6})\b/.exec(bodyText);
    expect(
      refMatch,
      `expected FE-... order reference in checkout confirmation:\n${bodyText}`,
    ).toBeTruthy();
    const orderReference = refMatch![1]!;

    const orderRows = await db<OrderRow>`
      select id, order_reference, status
      from orders.orders
      where order_reference = ${orderReference}
      limit 1
    `;
    const order = orderRows.at(0);
    expect(order, `expected persisted order for ${orderReference}`).toBeTruthy();
    if (!order) return;

    const orderId = Number(order.id);
    expect(order.status).toBe('pending');

    const reservationsAfterAccept = await db<ReservationRow>`
      select order_id, variant_id, warehouse_id, quantity
      from inventory.stock_reservations
      where order_id = ${orderId}
    `;
    expect(reservationsAfterAccept).toEqual([]);

    const movementsAfterAccept = await db<MovementRow>`
      select id
      from inventory.stock_movements
      where reference_type = 'order'
        and reference_id = ${String(orderId)}
    `;
    expect(movementsAfterAccept).toEqual([]);

    const balancesAfterAcceptRows = await db<BalanceRow>`
      select warehouse_id, on_hand, reserved
      from inventory.inventory_balances
      where variant_id = ${variantId}
      order by warehouse_id asc
    `;
    expect(toBalancesMap(balancesAfterAcceptRows)).toEqual(baselineBalances);

    // Step 5: Sign in to dashboard as seeded staff, verify hashed opaque session, and confirm order.
    await page.goto(`${dashboardUrl}/en/login`);
    await page.locator('#email').fill(staff.email);
    await page.locator('#password').fill(staff.password);
    await page.getByRole('button', { name: /Sign In/i }).click();
    await page.waitForURL(
      (url) => url.pathname.startsWith('/en') && !url.pathname.includes('/login'),
      {
        timeout: 20_000,
      },
    );

    const cookies = await context.cookies(dashboardUrl);
    const staffCookie = cookies.find((cookie) => cookie.name === 'findeg_staff_session');
    const legacyCookie = cookies.find((cookie) => cookie.name === 'admin_session');
    expect(
      staffCookie?.value,
      'expected findeg_staff_session cookie after staff login',
    ).toBeTruthy();
    expect(legacyCookie, 'legacy admin_session cookie must not be set').toBeUndefined();

    const rawToken = staffCookie!.value;
    const tokenHash = createHash('sha256').update(rawToken, 'utf8').digest('hex');

    const rawMatches = await db<SessionRow>`
      select id, token_hash, realm, revoked_at
      from identity.sessions
      where token_hash = ${rawToken}
    `;
    expect(rawMatches).toEqual([]);

    const hashedMatches = await db<SessionRow>`
      select id, token_hash, realm, revoked_at
      from identity.sessions
      where token_hash = ${tokenHash}
      limit 1
    `;
    const sessionRow = hashedMatches.at(0);
    expect(sessionRow, 'expected SHA-256 token hash in identity.sessions').toBeTruthy();
    expect(sessionRow?.realm).toBe('staff');
    expect(sessionRow?.revoked_at).toBeNull();

    // Open the newly created order detail page and confirm via UI status select (confirmOrderAction).
    await page.goto(`${dashboardUrl}/en/orders/${orderId}`);
    await expect(page.getByRole('heading', { name: new RegExp(orderReference) })).toBeVisible();
    await page.getByTestId('order-status-select').click();
    await page.getByRole('option', { name: /^Confirmed$/i }).click();
    await expect(page.getByRole('heading', { name: new RegExp(orderReference) })).toContainText(
      /confirmed/i,
      { timeout: 20_000 },
    );

    const reservationsAfterConfirm = await waitForCondition(
      async () => {
        const rows = await db<ReservationRow>`
          select order_id, variant_id, warehouse_id, quantity
          from inventory.stock_reservations
          where order_id = ${orderId}
        `;
        return rows.length > 0 ? rows : null;
      },
      { description: `inventory.stock_reservations rows for order ${orderId}` },
    );
    const reservedQty = reservationsAfterConfirm.reduce(
      (sum, row) => sum + Number(row.quantity),
      0,
    );
    expect(reservedQty).toBe(1);

    const balancesAfterConfirmRows = await db<BalanceRow>`
      select warehouse_id, on_hand, reserved
      from inventory.inventory_balances
      where variant_id = ${variantId}
      order by warehouse_id asc
    `;
    const totalReservedAfterConfirm = balancesAfterConfirmRows.reduce(
      (sum, row) => sum + Number(row.reserved),
      0,
    );
    expect(totalReservedAfterConfirm).toBe(baselineTotalReserved + 1);

    // Step 6: Wait for worker to drain platform.outbox order.confirmed:<orderId> -> 'delivered'.
    const outboxId = `order.confirmed:${orderId}`;
    const deliveredRow = await waitForCondition(
      async () => {
        const rows = await db<OutboxRow>`
          select id, kind, status
          from platform.outbox
          where id = ${outboxId}
            and kind = 'order.confirmed'
          limit 1
        `;
        const row = rows.at(0);
        return row?.status === 'delivered' ? row : null;
      },
      { timeoutMs: 25_000, description: `platform.outbox row ${outboxId} to reach delivered` },
    );
    expect(deliveredRow.status).toBe('delivered');

    const workerLogPath = process.env.WORKER_LOG_PATH;
    if (workerLogPath) {
      await waitForCondition(
        async () => {
          const logText = readFileSync(workerLogPath, 'utf8');
          return logText.includes('order.confirmed') && logText.includes(String(orderId))
            ? logText
            : null;
        },
        { timeoutMs: 10_000, description: `worker log entry for order.confirmed:${orderId}` },
      );
      const workerLog = readFileSync(workerLogPath, 'utf8');
      expect(workerLog).toContain('order.confirmed');
      expect(workerLog).toContain(String(orderId));
      expect(workerLog).not.toContain(guestEmail);
      expect(workerLog).not.toContain(guestName);
      expect(workerLog).not.toContain(guestPhone);
      expect(workerLog).not.toContain(guestPhoneLocal);
    }
  } finally {
    await db.end({ timeout: 5 });
  }
});
