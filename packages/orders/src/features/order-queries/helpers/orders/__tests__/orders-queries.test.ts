import { describe, expect, it, vi } from 'vitest';

const identityMocks = vi.hoisted(() => ({ getUsersByIds: vi.fn() }));
vi.mock('@findeg/identity', () => identityMocks);

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@findeg/db/connection', () => ({ db: mockDb }));

import {
  assertMutableOrderColumns,
  count,
  create,
  getById,
  getByUserId,
  getFiltered,
  getOrdersCountByStatus,
  getRecent,
  getReferencesByIds,
  getTotalRevenue,
  hasPurchasedProduct,
  isOrderReferenceConflict,
  updateOrder,
} from '../index';
import type { OrderReadExecutor, OrderTransaction } from '../../../../../helpers/database';

function chainable(result: unknown) {
  const promise = Promise.resolve(result);
  const obj = Object.assign(promise, {
    from: vi.fn(() => obj),
    innerJoin: vi.fn(() => obj),
    where: vi.fn(() => obj),
    orderBy: vi.fn(() => obj),
    groupBy: vi.fn(() => obj),
    limit: vi.fn(() => obj),
    offset: vi.fn(() => obj),
    values: vi.fn(() => obj),
    set: vi.fn(() => obj),
    returning: vi.fn(() => promise),
  });
  return obj;
}

describe('orders queries', () => {
  it('checks order reference conflicts and mutable column guards', () => {
    const violation = { code: '23505', constraint_name: 'uq_orders_order_reference' };
    expect(isOrderReferenceConflict(violation)).toBe(true);
    expect(isOrderReferenceConflict(Object.assign(new Error('Failed'), { cause: violation }))).toBe(
      true,
    );
    expect(isOrderReferenceConflict({ code: '23505', constraint_name: 'uq_other' })).toBe(false);
    expect(isOrderReferenceConflict(null)).toBe(false);
    expect(isOrderReferenceConflict('boom')).toBe(false);

    expect(() => {
      assertMutableOrderColumns({ trackingNumber: 'T1' });
    }).not.toThrow();
    expect(() => {
      assertMutableOrderColumns({ totalAmount: '0.00' });
    }).toThrow('Cannot update frozen order snapshot column: totalAmount');
  });

  it('hydrates orders via @findeg/identity and handles empty/guest branches', async () => {
    const orderRow = {
      id: 1,
      userId: 10,
      guestEmail: null,
      orderReference: 'FE-000001',
      status: 'pending',
      paymentStatus: 'unpaid',
      subtotal: '10.00',
      shippingCost: '5.00',
      totalAmount: '15.00',
      currency: 'EGP',
      shippingAddressSnapshot: null,
    };
    const guestRow = {
      ...orderRow,
      id: 2,
      userId: null,
      guestEmail: 'guest@example.com',
      shippingAddressSnapshot: { fullName: 'Guest Name' },
    };
    const itemRow = { id: 100, orderId: 1, quantity: 1 };
    identityMocks.getUsersByIds.mockResolvedValue([
      { id: 10, firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
    ]);

    expect(
      await getById(99, {
        select: vi.fn().mockReturnValue(chainable([])),
      } as unknown as OrderReadExecutor),
    ).toBeNull();
    expect(
      await getById(1, {
        select: vi
          .fn()
          .mockReturnValueOnce(chainable([orderRow]))
          .mockReturnValueOnce(chainable([itemRow])),
      } as unknown as OrderReadExecutor),
    ).toMatchObject({
      order: { customerName: 'Ada Lovelace', customerEmail: 'ada@example.com' },
      items: [itemRow],
    });
    expect(
      await getById(2, {
        select: vi
          .fn()
          .mockReturnValueOnce(chainable([guestRow]))
          .mockReturnValueOnce(chainable([])),
      } as unknown as OrderReadExecutor),
    ).toMatchObject({
      order: { customerName: 'Guest Name', customerEmail: 'guest@example.com' },
      items: [],
    });

    expect(
      await getReferencesByIds([], {
        select: vi.fn(),
      } as unknown as OrderReadExecutor),
    ).toEqual(new Map());
    const refSelect = vi.fn().mockReturnValue(
      chainable([
        { id: 1, orderReference: 'FE-000001' },
        { id: 2, orderReference: 'FE-000002' },
      ]),
    );
    const refs = await getReferencesByIds([1, 2, 1], {
      select: refSelect,
    } as unknown as OrderReadExecutor);
    expect(refSelect).toHaveBeenCalledTimes(1);
    expect(refs).toEqual(
      new Map([
        [1, 'FE-000001'],
        [2, 'FE-000002'],
      ]),
    );

    const filtered = await getFiltered(
      {
        status: 'pending',
        paymentStatus: 'unpaid',
        userId: 10,
        startDate: new Date(),
        endDate: new Date(),
        search: '1',
      },
      {
        select: vi
          .fn()
          .mockReturnValueOnce(chainable([orderRow, guestRow]))
          .mockReturnValueOnce(chainable([{ count: 2 }]))
          .mockReturnValueOnce(chainable([itemRow])),
      } as unknown as OrderReadExecutor,
    );
    expect(filtered.total).toBe(2);
    expect(filtered.orders).toHaveLength(2);

    const emptyFiltered = await getFiltered({ search: 'FE-MISSING' }, {
      select: vi
        .fn()
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ count: 0 }])),
    } as unknown as OrderReadExecutor);
    expect(emptyFiltered).toEqual({ orders: [], total: 0 });

    mockDb.select.mockReturnValueOnce(chainable([])).mockReturnValueOnce(chainable([{ count: 0 }]));
    expect(await getRecent()).toEqual([]);

    expect(
      await getByUserId(10, {
        select: vi.fn().mockReturnValue(chainable([])),
      } as unknown as OrderReadExecutor),
    ).toEqual([]);
    expect(
      await getByUserId(10, {
        select: vi
          .fn()
          .mockReturnValueOnce(chainable([orderRow]))
          .mockReturnValueOnce(chainable([itemRow])),
      } as unknown as OrderReadExecutor),
    ).toHaveLength(1);

    expect(
      await hasPurchasedProduct(10, 5, {
        select: vi.fn().mockReturnValue(chainable([{ id: 1 }])),
      } as unknown as OrderReadExecutor),
    ).toBe(true);
    expect(
      await count({ status: 'pending', userId: 10, paymentStatus: 'unpaid' }, {
        select: vi.fn().mockReturnValue(chainable([{ value: 2 }])),
      } as unknown as OrderReadExecutor),
    ).toBe(2);
    expect(
      await count(undefined, {
        select: vi.fn().mockReturnValue(chainable([{ value: 5 }])),
      } as unknown as OrderReadExecutor),
    ).toBe(5);
    expect(
      await getOrdersCountByStatus({
        select: vi.fn().mockReturnValue(chainable([{ status: 'pending', count: 2 }])),
      } as unknown as OrderReadExecutor),
    ).toEqual([{ status: 'pending', count: 2 }]);
    expect(
      await getTotalRevenue(new Date(), new Date(), {
        select: vi.fn().mockReturnValue(chainable([{ total: '42.50' }])),
      } as unknown as OrderReadExecutor),
    ).toBe(42.5);
    expect(
      await getTotalRevenue(undefined, undefined, {
        select: vi.fn().mockReturnValue(chainable([])),
      } as unknown as OrderReadExecutor),
    ).toBe(0);
  });

  it('creates orders with savepoint retry and updates allowed mutable columns', async () => {
    const createdOrder = { id: 7, orderReference: 'FE-000007' };
    const createdItem = { id: 70, orderId: 7 };
    let spCalls = 0;
    const spTx = {
      insert: vi.fn(() => {
        spCalls += 1;
        if (spCalls === 1) {
          return {
            values: () => ({
              returning: () =>
                Promise.reject(
                  Object.assign(new Error('collision'), {
                    code: '23505',
                    constraint_name: 'uq_orders_order_reference',
                  }),
                ),
            }),
          };
        }
        return chainable([createdOrder]);
      }),
    };
    const activeTx = {
      transaction: vi.fn((fn: (sp: unknown) => Promise<unknown>) => fn(spTx)),
      insert: vi.fn().mockReturnValue(chainable([createdItem])),
      update: vi.fn().mockReturnValue(chainable(undefined)),
    } as unknown as OrderTransaction;

    const result = await create(
      {
        subtotal: '10.00',
        shippingCost: '5.00',
        totalAmount: '15.00',
        items: [{ productId: 1, quantity: 1 }],
      },
      activeTx,
    );
    expect(result).toEqual({ order: createdOrder, items: [createdItem] });
    expect(spCalls).toBe(2);

    await updateOrder(7, { trackingNumber: 'TRK-7' }, activeTx);
    expect(activeTx.update).toHaveBeenCalledOnce();
  });
});
