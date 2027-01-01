import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_CODES } from '@findeg/db/types';
import { err, ok } from '@findeg/domain-errors';
import { reserve } from '@findeg/inventory';
import { audit, outbox } from '@findeg/platform';
import { createOrders } from '../../../helpers';
import { storedOrder } from '../../../__tests__/fixture';
import { ORDER_CONFIRMED_KIND, orderConfirmedId } from '../../order-events';

vi.mock('@findeg/platform', () => ({
  audit: {
    record: vi.fn(() => Promise.resolve({ id: 1 })),
    listByEntity: vi.fn(() => Promise.resolve([])),
  },
  outbox: {
    enqueue: vi.fn(() => Promise.resolve({ enqueued: true })),
  },
}));

vi.mock('@findeg/inventory', () => ({
  reserve: vi.fn(),
}));

const writer = {
  kind: 'staff' as const,
  userId: 1,
  permissionCodes: [PERMISSION_CODES.ADMIN_ORDERS_WRITE],
};
const now = new Date('2026-10-14T08:00:00Z');

function confirmDatabase(orderRows: unknown[], itemRows: unknown[] = []) {
  const calls: { name: string; args: unknown[] }[] = [];
  const selectResults = [orderRows, itemRows];
  const makeSelectChain = (result: unknown) => {
    const chain: Record<string, unknown> = {};
    for (const name of ['from', 'where', 'for']) {
      chain[name] = (...args: unknown[]) => {
        calls.push({ name, args });
        return chain;
      };
    }
    chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject);
    return chain;
  };
  const updateChain: Record<string, unknown> = {};
  for (const name of ['set', 'where']) {
    updateChain[name] = (...args: unknown[]) => {
      calls.push({ name, args });
      return updateChain;
    };
  }
  updateChain.then = (
    resolve: (value: unknown) => unknown,
    reject?: (reason: unknown) => unknown,
  ) => Promise.resolve(undefined).then(resolve, reject);

  const tx = {
    select: (...args: unknown[]) => {
      calls.push({ name: 'select', args });
      return makeSelectChain(selectResults.shift() ?? []);
    },
    update: (...args: unknown[]) => {
      calls.push({ name: 'update', args });
      return updateChain;
    },
  };
  const db = {
    transaction: (fn: (activeTx: typeof tx) => unknown) => fn(tx),
  };
  return {
    db,
    tx,
    callsTo: (name: string) => calls.filter((call) => call.name === name),
  };
}

describe('orders.confirmOrder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(reserve).mockResolvedValue(ok([{ variantId: 10, warehouseId: 1, quantity: 2 }]));
  });

  it('refuses actors without order-write permission before touching the database', async () => {
    const fake = confirmDatabase([]);
    const api = createOrders({ db: fake.db as never, now: () => now });

    await expect(
      api.confirmOrder({ kind: 'staff', userId: 2, permissionCodes: [] }, 9),
    ).resolves.toEqual(err('ORDERS_NOT_AUTHORIZED'));
    expect(fake.callsTo('select')).toHaveLength(0);
    expect(reserve).not.toHaveBeenCalled();
  });

  it('refuses non-positive or non-integer order IDs', async () => {
    const fake = confirmDatabase([]);
    const api = createOrders({ db: fake.db as never, now: () => now });

    await expect(api.confirmOrder(writer, 0)).resolves.toEqual(
      err('ORDERS_INVALID_ORDER_ID', { orderId: 0 }),
    );
    expect(fake.callsTo('select')).toHaveLength(0);
  });

  it('returns ORDERS_NOT_FOUND when the order does not exist', async () => {
    const fake = confirmDatabase([]);
    const api = createOrders({ db: fake.db as never, now: () => now });

    await expect(api.confirmOrder(writer, 404)).resolves.toEqual(
      err('ORDERS_NOT_FOUND', { orderId: 404 }),
    );
    expect(reserve).not.toHaveBeenCalled();
  });

  it('treats an already-confirmed order as a zero-write idempotent no-op', async () => {
    const fake = confirmDatabase([storedOrder({ id: 9, status: 'confirmed' })]);
    const api = createOrders({ db: fake.db as never, now: () => now });

    await expect(api.confirmOrder(writer, 9)).resolves.toEqual(
      ok({ changed: false, previousStatus: 'confirmed', status: 'confirmed' }),
    );
    expect(reserve).not.toHaveBeenCalled();
    expect(fake.callsTo('update')).toHaveLength(0);
    expect(audit.record).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it.each(['processing', 'shipped', 'delivered', 'cancelled', 'refunded'] as const)(
    'refuses confirming a %s order with zero writes',
    async (status) => {
      const fake = confirmDatabase([storedOrder({ id: 9, status })]);
      const api = createOrders({ db: fake.db as never, now: () => now });

      const result = await api.confirmOrder(writer, 9);

      expect(result).toMatchObject({
        ok: false,
        error: {
          code: 'ORDERS_INVALID_STATUS_TRANSITION',
          details: { orderId: 9, from: status, to: 'confirmed' },
        },
      });
      expect(reserve).not.toHaveBeenCalled();
      expect(fake.callsTo('update')).toHaveLength(0);
      expect(audit.record).not.toHaveBeenCalled();
      expect(outbox.enqueue).not.toHaveBeenCalled();
    },
  );

  it('returns INVENTORY_INSUFFICIENT_STOCK and writes nothing when reserve reports shortage', async () => {
    const shortfalls = [{ variantId: 10, requested: 3, available: 1 }];
    vi.mocked(reserve).mockResolvedValueOnce(err('INVENTORY_INSUFFICIENT_STOCK', { shortfalls }));
    const fake = confirmDatabase(
      [storedOrder({ id: 9, status: 'pending' })],
      [{ variantId: 10, stockVariantId: 10, unitsPerItem: 1, quantity: 3 }],
    );
    const api = createOrders({ db: fake.db as never, now: () => now });

    const result = await api.confirmOrder(writer, 9);

    expect(result).toEqual(err('INVENTORY_INSUFFICIENT_STOCK', { shortfalls }));
    expect(reserve).toHaveBeenCalledWith(fake.tx, 9, [{ variantId: 10, quantity: 3 }]);
    expect(fake.callsTo('update')).toHaveLength(0);
    expect(audit.record).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('reserves stock, marks confirmed, writes audit, and enqueues order.confirmed v1 in one tx', async () => {
    const fake = confirmDatabase(
      [storedOrder({ id: 9, status: 'pending' })],
      [
        { variantId: 10, stockVariantId: 10, unitsPerItem: 1, quantity: 2 },
        { variantId: 11, stockVariantId: 11, unitsPerItem: 1, quantity: 1 },
      ],
    );
    const api = createOrders({ db: fake.db as never, now: () => now });

    const result = await api.confirmOrder(writer, 9);

    expect(result).toEqual(ok({ changed: true, previousStatus: 'pending', status: 'confirmed' }));
    expect(fake.callsTo('for')[0]?.args[0]).toBe('update');
    expect(reserve).toHaveBeenCalledWith(fake.tx, 9, [
      { variantId: 10, quantity: 2 },
      { variantId: 11, quantity: 1 },
    ]);
    expect(fake.callsTo('set')[0]?.args[0]).toMatchObject({ status: 'confirmed', updatedAt: now });
    expect(audit.record).toHaveBeenCalledWith(fake.tx, {
      adminUserId: 1,
      entityType: 'order',
      entityId: '9',
      action: 'update_status',
      oldValues: { status: 'pending' },
      newValues: { status: 'confirmed' },
      createdAt: now,
    });
    expect(outbox.enqueue).toHaveBeenCalledWith(fake.tx, {
      id: orderConfirmedId(9),
      kind: ORDER_CONFIRMED_KIND,
      payload: { orderId: 9 },
    });
    expect(ORDER_CONFIRMED_KIND).toBe('order.confirmed');
    expect(orderConfirmedId(9)).toBe('order.confirmed:9');
  });
});
