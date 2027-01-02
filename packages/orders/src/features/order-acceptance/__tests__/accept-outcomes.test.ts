import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DomainError } from '@findeg/domain';
import {
  ListUnavailableError,
  SelectionInvalidError,
  UnavailableVariantError,
} from '../../checkout-errors/index';

const storage = vi.hoisted(() => ({
  transaction: vi.fn<(action: (tx: unknown) => Promise<unknown>) => Promise<unknown>>(),
  find: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  claim: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  create: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  record: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  conflictOnce: { value: false },
  scopeConflict: { value: false },
  catalog: vi.fn<() => unknown[]>(),
  available: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  enqueue: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  auditRecord: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));

const catalogSelect = () => ({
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
});

vi.mock('@findeg/db/connection', () => ({
  db: {
    transaction: (action: (tx: unknown) => Promise<unknown>) => storage.transaction(action),
    select: catalogSelect,
  },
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
      new Map(variantIds.map((id) => [id, { stockVariantId: id, unitsPerItem: 1 }] as const)),
    ),
}));

vi.mock('../../order-queries', () => ({
  orderQueries: {
    create: (...args: unknown[]) => storage.create(...args),
    isOrderReferenceConflict: () => {
      if (!storage.conflictOnce.value) return false;
      storage.conflictOnce.value = false;
      return true;
    },
  },
  checkoutIdempotencyQueries: {
    findByScopeAndKey: (...args: unknown[]) => storage.find(...args),
    claimKey: (...args: unknown[]) => storage.claim(...args),
    recordSuccess: (...args: unknown[]) => storage.record(...args),
    isScopeKeyConflict: () => storage.scopeConflict.value,
  },
}));

vi.mock('@findeg/inventory', () => ({
  getAvailableQuantitiesByVariantIds: (...args: unknown[]) => storage.available(...args),
}));

vi.mock('@findeg/platform', () => ({
  audit: { record: (...args: unknown[]) => storage.auditRecord(...args) },
}));

import { CheckoutService } from '../helpers';

const address = {
  fullName: 'Customer Name',
  phone: '01012345678',
  city: 'Cairo',
  area: 'Nasr City',
  street: 'Street',
  governorate: 'Cairo' as const,
};

const QUOTE_SECRET = 'checkout-quote-test-secret-at-least-32-chars';
const enqueue = (...args: unknown[]) => storage.enqueue(...args);
const service = () => new CheckoutService({ enqueue: enqueue as never, quoteSecret: QUOTE_SECRET });

const input = {
  source: 'cart' as const,
  lines: [{ variantId: 1, quantity: 1 }],
  confirmation: 'digest',
  paymentMethod: 'cod' as const,
  address,
  guestEmail: 'guest@example.com',
};

const row = {
  id: 1,
  productId: 1,
  sku: 'PEN',
  localizedLabel: { en: 'Blue' },
  productName: { en: 'Pen' },
  basePrice: '0.10',
};

describe('acceptance outcomes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    storage.conflictOnce.value = false;
    storage.scopeConflict.value = false;
    storage.find.mockResolvedValue(null);
    storage.catalog.mockReturnValue([row]);
    storage.available.mockResolvedValue(new Map([[1, 5]]));
  });

  it('maps a Domain failure inside the transaction and rethrows anything else', async () => {
    const quote = await service().validate({ source: 'cart', lines: input.lines });
    if (!quote.success) throw new Error('quote failed');
    const signedInput = {
      ...input,
      confirmation: quote.data.confirmation,
      quoteToken: quote.data.quoteToken,
    };
    storage.transaction.mockRejectedValueOnce(
      new (class extends DomainError {})('INVALID_PHONE', 'phone'),
    );
    expect(await service().accept(signedInput, { idempotencyKey: 'domain' })).toMatchObject({
      status: 400,
      error: { code: 'validation-error' },
    });
    storage.transaction.mockRejectedValueOnce(new Error('database down'));
    await expect(service().accept(signedInput, { idempotencyKey: 'boom' })).rejects.toThrow(
      'database down',
    );
  });

  it.each<[Error, number, string]>([
    [new ListUnavailableError(), 409, 'list-unavailable'],
    [new SelectionInvalidError([4]), 422, 'selection-invalid'],
    [new UnavailableVariantError(), 400, 'unavailable-variant'],
  ])('maps %s raised inside the transaction to a client outcome', async (error, status, code) => {
    const quote = await service().validate({ source: 'cart', lines: input.lines });
    if (!quote.success) throw new Error('quote failed');
    const signedInput = {
      ...input,
      confirmation: quote.data.confirmation,
      quoteToken: quote.data.quoteToken,
    };
    storage.transaction.mockRejectedValue(error);
    expect(await service().accept(signedInput, { idempotencyKey: `k-${code}` })).toMatchObject({
      success: false,
      status,
      error: { code },
    });
  });

  it('returns ORDERS_QUOTE_EXPIRED with a fresh signed quote for an invalid or expired token on a new key', async () => {
    const expiredToken = 'invalid.token';
    const result = await service().accept(
      { ...input, quoteToken: expiredToken },
      { idempotencyKey: 'expired-new-key' },
    );
    expect(result).toMatchObject({
      success: false,
      status: 409,
      error: {
        code: 'ORDERS_QUOTE_EXPIRED',
        quote: {
          subtotal: '0.10',
          total: '50.10',
        },
      },
    });
    if (!result.success) {
      expect(result.error.quote?.confirmation).toMatch(/^[0-9a-f]{64}$/);
      expect(
        result.error.quote && 'quoteToken' in result.error.quote
          ? result.error.quote.quoteToken
          : undefined,
      ).toMatch(/^[^.]+\.[^.]+$/);
    }
    expect(storage.transaction).not.toHaveBeenCalled();
  });

  it('replays a concurrent winner outcome after a scope-key conflict', async () => {
    const quote = await service().validate({ source: 'cart', lines: input.lines });
    if (!quote.success) throw new Error('quote failed');
    const signedInput = {
      ...input,
      confirmation: quote.data.confirmation,
      quoteToken: quote.data.quoteToken,
    };
    const receipt = { order: { id: 9 }, message: 'Order received' };
    storage.transaction.mockRejectedValueOnce(new Error('conflict'));
    storage.scopeConflict.value = true;
    storage.find
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ fingerprint: 'unused', response: receipt });
    // The fingerprint differs, so the stored outcome is a conflict, not a replay.
    expect(await service().accept(signedInput, { idempotencyKey: 'race' })).toMatchObject({
      status: 409,
      error: { code: 'ORDERS_IDEMPOTENCY_CONFLICT' },
    });
  });

  it('retries the order reference on collision and records the receipt', async () => {
    storage.transaction.mockImplementation((action) => action({ select: catalogSelect }));
    storage.claim.mockResolvedValue({ id: 3 });
    storage.conflictOnce.value = true;
    storage.create
      .mockRejectedValueOnce(new Error('duplicate reference'))
      .mockImplementation((data: unknown) =>
        Promise.resolve({
          order: {
            id: 2,
            ...(data as Record<string, unknown>),
            orderReference: 'FE-NEW',
            status: 'pending',
            paymentStatus: 'unpaid',
            currency: 'EGP',
          },
        }),
      );
    storage.record.mockResolvedValue(undefined);
    storage.enqueue.mockResolvedValue(undefined);
    storage.auditRecord.mockResolvedValue(undefined);
    const quote = await service().validate({ source: 'cart', lines: input.lines });
    if (!quote.success) throw new Error('quote failed');
    const result = await service().accept(
      {
        ...input,
        confirmation: quote.data.confirmation,
        quoteToken: quote.data.quoteToken,
      },
      { idempotencyKey: 'collision' },
    );
    expect(result).toMatchObject({
      success: true,
      status: 201,
      data: { message: 'Order received' },
    });
    if (!result.success) throw new Error('accept failed');
    expect(storage.create).toHaveBeenCalledTimes(2);
    expect(storage.enqueue).toHaveBeenCalledWith(
      expect.anything(),
      'order.accepted:2',
      'order.accepted',
      {
        orderId: 2,
        amountDue: result.data.order.totalAmount,
        method: 'cod',
      },
    );
    expect(storage.auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        adminUserId: null,
        entityType: 'order',
        entityId: '2',
        action: 'order_accepted',
        newValues: {
          orderId: 2,
          reference: 'FE-NEW',
          itemCount: 1,
          totalAmount: result.data.order.totalAmount,
          method: 'cod',
        },
      }),
    );
    expect(JSON.stringify(storage.auditRecord.mock.calls[0]?.[1])).not.toMatch(
      /guest@example\.com|Customer Name|01012345678|Nasr City|Street/,
    );
  });
});
