import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({
  catalog: vi.fn<() => unknown[]>(),
  transaction: vi.fn<(action: (tx: unknown) => Promise<unknown>) => Promise<unknown>>(),
  find: vi.fn(),
  claim:
    vi.fn<
      (
        ...args: Parameters<
          typeof import('../../order-queries').checkoutIdempotencyQueries.claimKey
        >
      ) => Promise<unknown>
    >(),
  create:
    vi.fn<
      (
        ...args: Parameters<typeof import('../../order-queries').orderQueries.create>
      ) => Promise<unknown>
    >(),
  available: vi.fn<(variantIds: number[], tx?: unknown) => Promise<Map<number, number>>>(),
  record:
    vi.fn<
      (
        ...args: Parameters<
          typeof import('../../order-queries').checkoutIdempotencyQueries.recordSuccess
        >
      ) => Promise<unknown>
    >(),
  enqueue: vi.fn(),
  auditRecord: vi.fn(),
}));

vi.mock('@findeg/catalog', () => ({
  lockVariantsForShare: () =>
    Promise.resolve(
      storage.catalog().map((row) => {
        const v = row as { id: number; productId: number; sku: string; productName: unknown };
        return {
          variantId: v.id,
          productId: v.productId,
          sku: v.sku,
          localizedName: v.productName,
          variantActive: true,
          productActive: true,
        };
      }),
    ),
  findVariantCandidatesForCategory: () =>
    Promise.resolve(
      storage.catalog().map((row) => {
        const v = row as { id: number };
        return { variantId: v.id, categoryId: 1, attributes: {} };
      }),
    ),
  getVariantDisplayDetails: () =>
    Promise.resolve(
      storage.catalog().map((row) => {
        const v = row as {
          id: number;
          productId: number;
          sku: string;
          localizedLabel: unknown;
          productName: unknown;
          basePrice: string;
          baseUnitQuantity?: number;
        };
        return {
          variantId: v.id,
          productId: v.productId,
          sku: v.sku,
          variantLabel: v.localizedLabel,
          productName: v.productName,
          brandName: null,
          price: v.basePrice,
          baseUnitQuantity: v.baseUnitQuantity ?? 1,
        };
      }),
    ),
  stockUnits: (variantIds: number[]) =>
    Promise.resolve(
      new Map(
        variantIds.map((id) => {
          const row = storage.catalog().find((r) => (r as { id: number }).id === id) as
            { id: number; baseVariantId?: number | null; baseUnitQuantity?: number } | undefined;
          const baseVariantId = row?.baseVariantId ?? null;
          return [
            id,
            {
              stockVariantId: baseVariantId ?? id,
              unitsPerItem: baseVariantId !== null ? (row?.baseUnitQuantity ?? 1) : 1,
            },
          ] as const;
        }),
      ),
    ),
}));

vi.mock('@findeg/db/connection', () => ({
  db: {
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          where: () => ({
            orderBy: () => {
              const rows = storage.catalog();
              return {
                then: (resolve: (rows: unknown) => unknown) => Promise.resolve(rows).then(resolve),
                for: () => rows,
              };
            },
          }),
        }),
      }),
    }),
    transaction: storage.transaction,
  },
}));
vi.mock('../../order-queries', () => ({
  orderQueries: { create: storage.create, isOrderReferenceConflict: () => false },
  checkoutIdempotencyQueries: {
    findByScopeAndKey: storage.find,
    claimKey: storage.claim,
    recordSuccess: storage.record,
    isScopeKeyConflict: () => false,
  },
}));

vi.mock('@findeg/inventory', () => ({
  getAvailableQuantitiesByVariantIds: storage.available,
}));

vi.mock('@findeg/platform', () => ({
  audit: { record: storage.auditRecord },
}));

import { db } from '@findeg/db/connection';
import { CheckoutService } from '../helpers';

const QUOTE_SECRET = 'checkout-quote-test-secret-at-least-32-chars';

const address = {
  fullName: 'Customer Name',
  phone: '01012345678',
  city: 'Cairo',
  area: 'Nasr City',
  street: 'Street',
};

describe('Checkout acceptance checks unlocked availability without reserving stock', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    storage.transaction.mockImplementation((action) => action(db));
    storage.catalog.mockReturnValue([
      {
        id: 1,
        productId: 1,
        sku: 'PEN',
        localizedLabel: { en: 'Blue' },
        productName: { en: 'Pen' },
        basePrice: '0.10',
      },
    ]);
    storage.find.mockResolvedValue(null);
    storage.claim.mockResolvedValue({ id: 1 });
    storage.available.mockResolvedValue(new Map([[1, 5]]));
    storage.create.mockImplementation((data) =>
      Promise.resolve({
        order: {
          id: 1,
          ...data,
          totalAmount: data.totalAmount,
          orderReference: data.orderReference,
        },
      }),
    );
  });

  it('ignores malformed shipping environment overrides at the command boundary', async () => {
    vi.stubEnv('CHECKOUT_FLAT_SHIPPING_FEE', '1.005');
    try {
      const service = new CheckoutService({ enqueue: storage.enqueue, quoteSecret: QUOTE_SECRET });
      const quote = await service.validate({
        source: 'cart',
        lines: [{ variantId: 1, quantity: 1 }],
      });
      expect(quote).toMatchObject({ success: true, data: { shipping: '50.00', total: '50.10' } });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses merged quantities 998+2 at the command boundary', async () => {
    const service = new CheckoutService({ enqueue: storage.enqueue, quoteSecret: QUOTE_SECRET });
    const lines = [
      { variantId: 1, quantity: 998 },
      { variantId: 1, quantity: 2 },
    ];
    expect(await service.validate({ source: 'cart', lines })).toMatchObject({
      success: false,
      status: 400,
      error: { code: 'validation-error' },
    });
    expect(
      await service.accept(
        {
          source: 'cart',
          lines,
          confirmation: 'unused',
          paymentMethod: 'cod',
          address,
          guestEmail: 'guest@example.com',
        },
        { idempotencyKey: 'overflow' },
      ),
    ).toMatchObject({ success: false, status: 400, error: { code: 'validation-error' } });
    expect(storage.find).not.toHaveBeenCalled();
  });

  it('persists Domain pricing and merged lines with unlocked availability check, then replays', async () => {
    let now = new Date('2026-10-14T10:00:00.000Z');
    const service = new CheckoutService({
      enqueue: storage.enqueue,
      quoteSecret: QUOTE_SECRET,
      clock: () => now,
    });
    const lines = [
      { variantId: 1, quantity: 2 },
      { variantId: 1, quantity: 1 },
    ];
    const quote = await service.validate({ source: 'cart', lines });
    if (!quote.success) throw new Error('Quote failed');
    const input = {
      source: 'cart' as const,
      lines,
      confirmation: quote.data.confirmation,
      quoteToken: quote.data.quoteToken,
      paymentMethod: 'cod' as const,
      address,
      guestEmail: 'GUEST@EXAMPLE.COM',
    };
    const context = { idempotencyKey: 'allocation' };
    const accepted = await service.accept(input, context);
    expect(accepted).toMatchObject({
      success: true,
      status: 201,
      data: { order: { totalAmount: '50.30' } },
    });
    expect(storage.available).toHaveBeenCalledWith([1], db);
    expect(storage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        subtotal: '0.30',
        shippingCost: '50.00',
        totalAmount: '50.30',
        guestEmail: 'guest@example.com',
        items: [expect.objectContaining({ quantity: 3, unitPrice: '0.10', lineTotal: '0.30' })],
      }),
      db,
    );
    const saved = storage.record.mock.calls[0][1];
    storage.find.mockResolvedValue({
      fingerprint: storage.claim.mock.calls[0][0].fingerprint,
      response: saved.response,
    });
    storage.catalog.mockImplementation(() => {
      throw new Error('Replay must not reprice');
    });
    // Advance clock past 15-minute quote expiry; replay check still runs first!
    now = new Date('2026-10-14T10:30:00.000Z');
    expect(await service.accept(input, context)).toEqual(accepted);
    expect(storage.create).toHaveBeenCalledTimes(1);
    expect(storage.enqueue).toHaveBeenCalledTimes(1);
    expect(storage.auditRecord).toHaveBeenCalledTimes(1);
    if (!accepted.success) throw new Error('Expected accept success');
    expect(storage.auditRecord).toHaveBeenCalledWith(db, {
      adminUserId: null,
      entityType: 'order',
      entityId: '1',
      action: 'order_accepted',
      newValues: {
        orderId: 1,
        reference: accepted.data.order.orderReference,
        itemCount: 3,
        totalAmount: '50.30',
        method: 'cod',
      },
      createdAt: new Date('2026-10-14T10:00:00.000Z'),
    });
    expect(JSON.stringify(storage.auditRecord.mock.calls[0]?.[1])).not.toMatch(
      /guest@example\.com|Customer Name|01012345678|Nasr City|Street/i,
    );
  });

  it('returns the new domain Quote on changed terms before creating or checking stock', async () => {
    const service = new CheckoutService({ enqueue: storage.enqueue, quoteSecret: QUOTE_SECRET });
    const lines = [{ variantId: 1, quantity: 1 }];
    const quote = await service.validate({ source: 'cart', lines });
    if (!quote.success) throw new Error('Quote failed');
    storage.catalog.mockReturnValue([
      { id: 1, productId: 1, sku: 'PEN', productName: { en: 'Pen' }, basePrice: '0.20' },
    ]);
    const result = await service.accept(
      {
        source: 'cart',
        lines,
        confirmation: quote.data.confirmation,
        quoteToken: quote.data.quoteToken,
        paymentMethod: 'cod',
        address,
        guestEmail: 'guest@example.com',
      },
      { idempotencyKey: 'changed' },
    );
    expect(result).toMatchObject({
      status: 409,
      error: {
        code: 'reconfirmation-required',
        quote: {
          subtotal: '0.20',
          total: '50.20',
        },
      },
    });
    if (!result.success) {
      expect(
        result.error.quote && 'quoteToken' in result.error.quote
          ? result.error.quote.quoteToken
          : undefined,
      ).toMatch(/^[^.]+\.[^.]+$/);
    }
    expect(storage.create).not.toHaveBeenCalled();
    expect(storage.available).not.toHaveBeenCalled();
    expect(storage.record).not.toHaveBeenCalled();
  });

  it('returns ORDERS_INSUFFICIENT_STOCK shortfalls before writing any order or outbox event', async () => {
    const service = new CheckoutService({ enqueue: storage.enqueue, quoteSecret: QUOTE_SECRET });
    const lines = [{ variantId: 1, quantity: 6 }];
    const quote = await service.validate({ source: 'cart', lines });
    if (!quote.success) throw new Error('Quote failed');
    expect(
      await service.accept(
        {
          source: 'cart',
          lines,
          confirmation: quote.data.confirmation,
          quoteToken: quote.data.quoteToken,
          paymentMethod: 'cod',
          address,
          guestEmail: 'guest@example.com',
        },
        { idempotencyKey: 'short' },
      ),
    ).toMatchObject({
      status: 409,
      error: {
        code: 'ORDERS_INSUFFICIENT_STOCK',
        shortfalls: [{ variantId: 1, requested: 6, available: 5 }],
      },
    });
    expect(storage.create).not.toHaveBeenCalled();
    expect(storage.enqueue).not.toHaveBeenCalled();
    expect(storage.auditRecord).not.toHaveBeenCalled();
    expect(storage.record).not.toHaveBeenCalled();
  });

  it('refuses missing phone and guest email before accessing storage', async () => {
    const service = new CheckoutService({ enqueue: storage.enqueue, quoteSecret: QUOTE_SECRET });
    const input = {
      source: 'cart' as const,
      lines: [{ variantId: 1, quantity: 1 }],
      confirmation: 'unused',
      paymentMethod: 'cod' as const,
      address: { ...address },
      guestEmail: 'guest@example.com',
    };
    Reflect.deleteProperty(input.address, 'phone');
    expect(await service.accept(input, { idempotencyKey: 'no-phone' })).toMatchObject({
      status: 400,
      error: { code: 'validation-error' },
    });
    expect(
      await service.accept(
        { ...input, address, guestEmail: undefined },
        { idempotencyKey: 'no-email' },
      ),
    ).toMatchObject({ status: 400, error: { code: 'validation-error' } });
    expect(storage.find).not.toHaveBeenCalled();
  });
});
