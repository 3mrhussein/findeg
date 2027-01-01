import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { categories, products, productVariants } from '@findeg/db/schema/catalog';
import { inventoryBalances, warehouses } from '@findeg/db/schema/inventory';
import { checkoutIdempotency, orders } from '@findeg/db/schema/orders';
import { QUOTE_TOKEN_TTL_MS, createCheckoutService, verifyQuoteToken } from '@findeg/orders';
import { outbox as platformOutbox } from '@findeg/platform';
import {
  connectToTestDatabase,
  runConcurrently,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';

const QUOTE_SECRET = 'integration-checkout-quote-secret-min-32-chars';

const validAddress = {
  fullName: 'Nadia Hassan',
  phone: '01012345678',
  city: 'Cairo',
  area: 'Maadi',
  street: 'Road 9',
  building: '12',
};

describe('Checkout quote expiry and idempotency Exit Criterion #4 on real Postgres', () => {
  let testDb: TestDatabase;
  let sequence = 0;

  beforeAll(() => {
    testDb = connectToTestDatabase();
  });

  afterAll(async () => testDb.close());

  async function seedVariant(price = '40.00', onHand = 10) {
    sequence += 1;
    const tag = `${String(sequence)}-${randomUUID().slice(0, 6)}`;
    const category = (
      await testDb.db
        .insert(categories)
        .values({ slug: `cqe-cat-${tag}`, localizedName: { en: 'Staplers', ar: 'دباسات' } })
        .returning()
    ).at(0);
    if (!category) throw new Error('Failed to seed category');

    const product = (
      await testDb.db
        .insert(products)
        .values({
          slug: `cqe-product-${tag}`,
          localizedName: { en: 'Stapler', ar: 'دباسة' },
          localizedDescription: { en: 'Stapler desc', ar: 'وصف دباسة' },
          localizedLongDescription: { en: '', ar: '' },
          taxCategory: 'standard',
          categoryId: category.id,
        })
        .returning()
    ).at(0);
    if (!product) throw new Error('Failed to seed product');

    const variant = (
      await testDb.db
        .insert(productVariants)
        .values({
          productId: product.id,
          variantKey: 'default',
          sku: `CQE-SKU-${tag}`,
          basePrice: price,
          isDefault: true,
          isActive: true,
        })
        .returning()
    ).at(0);
    if (!variant) throw new Error('Failed to seed variant');

    const warehouse = (
      await testDb.db
        .insert(warehouses)
        .values({
          code: `CQE-WH-${tag}`,
          name: `Quote Expiry Warehouse ${tag}`,
          isActive: true,
        })
        .returning()
    ).at(0);
    if (!warehouse) throw new Error('Failed to seed warehouse');

    await testDb.db.insert(inventoryBalances).values({
      variantId: variant.id,
      warehouseId: warehouse.id,
      onHand,
      reserved: 0,
    });

    return { variantId: variant.id };
  }

  function makeService(clock: () => Date) {
    return createCheckoutService({
      clock,
      quoteSecret: QUOTE_SECRET,
      enqueue: async (tx, id, kind, payload) => {
        await platformOutbox.enqueue(tx, { id, kind, payload });
      },
    });
  }

  it('replays the original order after quote expiry AND after a catalog price change', async () => {
    const { variantId } = await seedVariant('40.00', 10);
    let now = new Date('2026-10-14T10:00:00.000Z');
    const service = makeService(() => now);

    const quote = await service.validate({
      source: 'cart',
      lines: [{ variantId, quantity: 1 }],
    });
    expect(quote.success).toBe(true);
    if (!quote.success) return;

    expect(verifyQuoteToken(quote.data.quoteToken, QUOTE_SECRET, now)).toEqual({
      ok: true,
      digest: quote.data.confirmation,
      expiresAt: now.getTime() + QUOTE_TOKEN_TTL_MS,
    });

    const input = {
      source: 'cart' as const,
      lines: [{ variantId, quantity: 1 }],
      confirmation: quote.data.confirmation,
      quoteToken: quote.data.quoteToken,
      paymentMethod: 'cod' as const,
      address: validAddress,
      guestEmail: `replay-${randomUUID().slice(0, 6)}@example.com`,
    };
    const context = {
      idempotencyKey: `cqe-replay-${randomUUID().slice(0, 8)}`,
      guestId: `cqe-guest-${randomUUID().slice(0, 8)}`,
    };

    const accepted = await service.accept(input, context);
    expect(accepted.success).toBe(true);
    if (!accepted.success) return;

    // Advance past 15-minute expiry AND mutate catalog price
    now = new Date(now.getTime() + QUOTE_TOKEN_TTL_MS + 5 * 60 * 1000);
    await testDb.db
      .update(productVariants)
      .set({ basePrice: '99.00' })
      .where(eq(productVariants.id, variantId));

    // Late retry with original key and original expired token returns the original order
    const replayed = await service.accept(input, context);
    expect(replayed).toEqual(accepted);

    const storedOrders = await testDb.db
      .select()
      .from(orders)
      .where(eq(orders.guestEmail, input.guestEmail));
    expect(storedOrders).toHaveLength(1);
    expect(storedOrders.at(0)?.totalAmount).toBe('90.00');
  });

  it('refuses a changed payload with ORDERS_IDEMPOTENCY_CONFLICT even after quote expiry', async () => {
    const { variantId } = await seedVariant('30.00', 10);
    let now = new Date('2026-10-14T10:00:00.000Z');
    const service = makeService(() => now);

    const quote = await service.validate({
      source: 'cart',
      lines: [{ variantId, quantity: 1 }],
    });
    expect(quote.success).toBe(true);
    if (!quote.success) return;

    const context = {
      idempotencyKey: `cqe-conflict-${randomUUID().slice(0, 8)}`,
      guestId: `cqe-guest-${randomUUID().slice(0, 8)}`,
    };
    const guestEmail = `conflict-${randomUUID().slice(0, 6)}@example.com`;
    const first = await service.accept(
      {
        source: 'cart',
        lines: [{ variantId, quantity: 1 }],
        confirmation: quote.data.confirmation,
        quoteToken: quote.data.quoteToken,
        paymentMethod: 'cod',
        address: validAddress,
        guestEmail,
      },
      context,
    );
    expect(first.success).toBe(true);

    now = new Date(now.getTime() + QUOTE_TOKEN_TTL_MS + 60_000);
    const conflict = await service.accept(
      {
        source: 'cart',
        lines: [{ variantId, quantity: 2 }],
        confirmation: quote.data.confirmation,
        quoteToken: quote.data.quoteToken,
        paymentMethod: 'cod',
        address: validAddress,
        guestEmail,
      },
      context,
    );
    expect(conflict).toMatchObject({
      success: false,
      status: 409,
      error: { code: 'ORDERS_IDEMPOTENCY_CONFLICT' },
    });
  });

  it('creates exactly one order when two concurrent submits share the same checkout key', async () => {
    const { variantId } = await seedVariant('50.00', 10);
    const now = new Date('2026-10-14T10:00:00.000Z');
    const service = makeService(() => now);

    const quote = await service.validate({
      source: 'cart',
      lines: [{ variantId, quantity: 1 }],
    });
    expect(quote.success).toBe(true);
    if (!quote.success) return;

    const guestEmail = `concurrent-${randomUUID().slice(0, 6)}@example.com`;
    const payload = {
      source: 'cart' as const,
      lines: [{ variantId, quantity: 1 }],
      confirmation: quote.data.confirmation,
      quoteToken: quote.data.quoteToken,
      paymentMethod: 'cod' as const,
      address: validAddress,
      guestEmail,
    };
    const context = {
      idempotencyKey: `cqe-race-${randomUUID().slice(0, 8)}`,
      guestId: `cqe-guest-${randomUUID().slice(0, 8)}`,
    };

    const [first, second] = await runConcurrently(
      async () => service.accept(payload, context),
      async () => service.accept(payload, context),
    );

    const results = [first, second];
    const successes = results.filter((r) => r.success);
    const inProgress = results.filter(
      (r) => !r.success && r.error.code === 'ORDERS_CHECKOUT_IN_PROGRESS',
    );
    expect(successes.length).toBeGreaterThanOrEqual(1);
    expect(successes.length + inProgress.length).toBe(2);

    const createdOrders = await testDb.db
      .select()
      .from(orders)
      .where(eq(orders.guestEmail, guestEmail));
    expect(createdOrders).toHaveLength(1);
  });

  it('returns ORDERS_QUOTE_EXPIRED with a fresh signed quote for expired, tampered, mismatched, or missing tokens on a new key', async () => {
    const { variantId } = await seedVariant('45.00', 10);
    let now = new Date('2026-10-14T10:00:00.000Z');
    const service = makeService(() => now);

    const quote = await service.validate({
      source: 'cart',
      lines: [{ variantId, quantity: 1 }],
    });
    expect(quote.success).toBe(true);
    if (!quote.success) return;

    const otherQuote = await service.validate({
      source: 'cart',
      lines: [{ variantId, quantity: 2 }],
    });
    expect(otherQuote.success).toBe(true);
    if (!otherQuote.success) return;

    // Tampered token (valid time)
    const tamperedKey = `cqe-tampered-${randomUUID().slice(0, 8)}`;
    const tamperedGuest = `tampered-${randomUUID().slice(0, 6)}@example.com`;
    const tampered = await service.accept(
      {
        source: 'cart',
        lines: [{ variantId, quantity: 1 }],
        confirmation: quote.data.confirmation,
        quoteToken: `${quote.data.quoteToken}x`,
        paymentMethod: 'cod',
        address: validAddress,
        guestEmail: tamperedGuest,
      },
      { idempotencyKey: tamperedKey, guestId: tamperedKey },
    );
    expect(tampered).toMatchObject({
      success: false,
      status: 409,
      error: {
        code: 'ORDERS_QUOTE_EXPIRED',
        quote: { confirmation: quote.data.confirmation, total: '95.00' },
      },
    });

    // Valid token for a different digest
    const mismatchedKey = `cqe-mismatch-${randomUUID().slice(0, 8)}`;
    const mismatched = await service.accept(
      {
        source: 'cart',
        lines: [{ variantId, quantity: 1 }],
        confirmation: quote.data.confirmation,
        quoteToken: otherQuote.data.quoteToken,
        paymentMethod: 'cod',
        address: validAddress,
        guestEmail: tamperedGuest,
      },
      { idempotencyKey: mismatchedKey, guestId: mismatchedKey },
    );
    expect(mismatched.success).toBe(false);
    if (!mismatched.success) expect(mismatched.error.code).toBe('ORDERS_QUOTE_EXPIRED');

    // Missing token
    const missingKey = `cqe-missing-${randomUUID().slice(0, 8)}`;
    const missing = await service.accept(
      {
        source: 'cart',
        lines: [{ variantId, quantity: 1 }],
        confirmation: quote.data.confirmation,
        paymentMethod: 'cod',
        address: validAddress,
        guestEmail: tamperedGuest,
      },
      { idempotencyKey: missingKey, guestId: missingKey },
    );
    expect(missing.success).toBe(false);
    if (!missing.success) expect(missing.error.code).toBe('ORDERS_QUOTE_EXPIRED');

    // Expired token after price change returns fresh quote with new price and valid new token
    now = new Date(now.getTime() + QUOTE_TOKEN_TTL_MS);
    await testDb.db
      .update(productVariants)
      .set({ basePrice: '55.00' })
      .where(eq(productVariants.id, variantId));

    const expiredKey = `cqe-expired-${randomUUID().slice(0, 8)}`;
    const expired = await service.accept(
      {
        source: 'cart',
        lines: [{ variantId, quantity: 1 }],
        confirmation: quote.data.confirmation,
        quoteToken: quote.data.quoteToken,
        paymentMethod: 'cod',
        address: validAddress,
        guestEmail: tamperedGuest,
      },
      { idempotencyKey: expiredKey, guestId: expiredKey },
    );
    expect(expired.success).toBe(false);
    if (expired.success) return;
    expect(expired.status).toBe(409);
    expect(expired.error.code).toBe('ORDERS_QUOTE_EXPIRED');
    expect(expired.error.quote?.total).toBe('105.00');
    expect(expired.error.quote?.confirmation).not.toBe(quote.data.confirmation);
    const freshToken =
      expired.error.quote && 'quoteToken' in expired.error.quote
        ? expired.error.quote.quoteToken
        : undefined;
    expect(verifyQuoteToken(freshToken, QUOTE_SECRET, now)).toMatchObject({
      ok: true,
      digest: expired.error.quote?.confirmation,
    });

    // Zero orders or idempotency rows persisted for any rejected token
    const storedOrders = await testDb.db
      .select()
      .from(orders)
      .where(eq(orders.guestEmail, tamperedGuest));
    expect(storedOrders).toHaveLength(0);
    for (const key of [tamperedKey, mismatchedKey, missingKey, expiredKey]) {
      const rows = await testDb.db
        .select()
        .from(checkoutIdempotency)
        .where(eq(checkoutIdempotency.key, key));
      expect(rows).toHaveLength(0);
    }
  });
});
