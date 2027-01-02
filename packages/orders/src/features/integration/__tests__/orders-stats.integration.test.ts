import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { products } from '@findeg/db/schema/catalog';
import { orders, orderItems } from '@findeg/db/schema/orders';
import { createOrders } from '@findeg/orders';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';

// Every Order here is dated in the past. Suites in this package share one database and some
// create Orders dated now, so a future date would collide with them once that day arrives.
describe('Orders statistics through the public PostgreSQL API', () => {
  let database: TestDatabase;
  beforeAll(() => {
    database = connectToTestDatabase();
  });
  afterAll(() => database.close());
  it('returns exact empty aggregates and a Cairo calendar trend', async () => {
    const result = await createOrders({
      db: database.db,
      now: () => new Date('2024-04-26T12:00:00Z'),
    }).getStats({ from: '2024-04-25', to: '2024-04-26', trendDays: 2 });
    expect(result).toMatchObject({
      currency: 'EGP',
      timezone: 'Africa/Cairo',
      totalOrders: 0,
      totalRevenue: 0n,
      todayOrders: 0,
      todayRevenue: 0n,
      topProducts: [],
      revenueByPeriod: [
        { date: '2024-04-25', revenue: 0n },
        { date: '2024-04-26', revenue: 0n },
      ],
    });
  });
  it('includes every status at exact accepted value and intersects trend/today with inclusive Cairo dates across DST', async () => {
    const statuses = [
      'pending',
      'confirmed',
      'processing',
      'shipped',
      'delivered',
      'cancelled',
      'refunded',
    ] as const;
    for (const [index, status] of statuses.entries()) {
      await database.db.insert(orders).values({
        orderReference: `FE-ST${String(index).padStart(4, '0')}`,
        status,
        subtotal: '0.10',
        shippingCost: '0.00',
        discountTotal: '0.00',
        totalAmount: '0.10',
        createdAt: new Date('2024-04-25T22:00:00Z'),
      });
    }
    // Cairo starts DST at local midnight on April 26: the day starts at 22:00 UTC,
    // and its next midnight is at 21:00 UTC. Both edges must use the local calendar.
    await database.db.insert(orders).values([
      {
        orderReference: 'FE-STE001',
        subtotal: '0.01',
        totalAmount: '0.01',
        createdAt: new Date('2024-04-25T21:59:59Z'),
      },
      {
        orderReference: 'FE-STE002',
        subtotal: '0.02',
        totalAmount: '0.02',
        createdAt: new Date('2024-04-26T20:59:59Z'),
      },
      {
        orderReference: 'FE-STE003',
        subtotal: '0.03',
        totalAmount: '0.03',
        createdAt: new Date('2024-04-26T21:00:00Z'),
      },
    ]);
    const api = createOrders({ db: database.db, now: () => new Date('2024-04-26T18:00:00Z') });
    expect(await api.getStats({ from: '2024-04-26', to: '2024-04-26' })).toMatchObject({
      totalOrders: 8,
      totalRevenue: 72n,
      todayOrders: 8,
      todayRevenue: 72n,
      ordersByStatus: {
        pending: 2,
        confirmed: 1,
        processing: 1,
        shipped: 1,
        delivered: 1,
        cancelled: 1,
        refunded: 1,
      },
      revenueByPeriod: [{ date: '2024-04-26', revenue: 72n }],
    });
    expect(
      await api.getStats({ from: '2024-04-26', to: '2024-04-26', liveOnly: true }),
    ).toMatchObject({
      totalRevenue: 52n,
      todayRevenue: 52n,
      revenueByPeriod: [{ date: '2024-04-26', revenue: 52n }],
    });
    expect(await api.getStats({ from: '2024-04-25', to: '2024-04-25' })).toMatchObject({
      totalOrders: 1,
      totalRevenue: 1n,
      todayOrders: 0,
      todayRevenue: 0n,
      revenueByPeriod: [{ date: '2024-04-25', revenue: 1n }],
    });
    expect((await api.getStats({ from: '2024-04-27' })).revenueByPeriod).toEqual([]);
  });
  it('ranks current catalog products by units with ID ties and canonical line revenue', async () => {
    const [first, second, deleted] = await database.db
      .insert(products)
      .values([
        {
          slug: 'orders-stats-first',
          localizedName: { en: 'First', ar: 'الأول' },
          localizedDescription: { en: 'First desc', ar: 'وصف الأول' },
          localizedLongDescription: { en: '', ar: '' },
          taxCategory: 'standard',
        },
        {
          slug: 'orders-stats-second',
          localizedName: { en: 'Second', ar: 'الثاني' },
          localizedDescription: { en: 'Second desc', ar: 'وصف الثاني' },
          localizedLongDescription: { en: '', ar: '' },
          taxCategory: 'standard',
        },
        {
          slug: 'orders-stats-deleted',
          localizedName: { en: 'Deleted', ar: 'محذوف' },
          localizedDescription: { en: 'Deleted desc', ar: 'وصف محذوف' },
          localizedLongDescription: { en: '', ar: '' },
          taxCategory: 'standard',
        },
      ])
      .returning();
    const [row] = await database.db
      .insert(orders)
      .values({
        orderReference: 'FE-STP001',
        subtotal: '50.37',
        totalAmount: '50.37',
        createdAt: new Date('2025-02-19T08:00:00Z'),
      })
      .returning();
    await database.db.insert(orderItems).values([
      {
        orderId: row.id,
        productId: first.id,
        quantity: 3,
        unitPrice: '9.99',
        discountAmount: '1.01',
        lineTotal: '28.96',
        productNameSnapshot: 'Old first',
      },
      {
        orderId: row.id,
        productId: second.id,
        quantity: 3,
        unitPrice: '7.14',
        discountAmount: '0.01',
        lineTotal: '21.41',
      },
      { orderId: row.id, productId: deleted.id, quantity: 10, unitPrice: '0', lineTotal: '0' },
      { orderId: row.id, productId: null, quantity: 10, unitPrice: '0', lineTotal: '0' },
    ]);
    await expect(
      database.sql`delete from catalog.products where id = ${deleted.id}`,
    ).rejects.toMatchObject({ code: '23503' });
    const api = createOrders({ db: database.db, now: () => new Date('2025-02-19T08:00:00Z') });
    expect((await api.getStats({ from: '2025-02-19', to: '2025-02-19' })).topProducts).toEqual([
      { id: deleted.id, name: 'Deleted', sold: 10, revenue: 0n },
      { id: first.id, name: 'First', sold: 3, revenue: 2896n },
      { id: second.id, name: 'Second', sold: 3, revenue: 2141n },
    ]);
    expect(
      (await api.getStats({ from: '2025-02-19', to: '2025-02-19', topProductsLimit: 1 }))
        .topProducts,
    ).toHaveLength(1);
    expect((await api.getStats({ from: '2025-02-01', to: '2025-02-18' })).topProducts).toEqual([]);
  });

  it('handles the repeated Cairo hour at the autumn DST boundary', async () => {
    await database.db.insert(orders).values([
      {
        orderReference: 'FE-STF001',
        subtotal: '1.00',
        totalAmount: '1.00',
        createdAt: new Date('2024-10-31T20:59:59Z'),
      },
      {
        orderReference: 'FE-STF002',
        subtotal: '2.00',
        totalAmount: '2.00',
        createdAt: new Date('2024-10-31T21:00:00Z'),
      },
      {
        orderReference: 'FE-STF003',
        subtotal: '3.00',
        totalAmount: '3.00',
        createdAt: new Date('2024-10-31T21:59:59Z'),
      },
      {
        orderReference: 'FE-STF004',
        subtotal: '4.00',
        totalAmount: '4.00',
        createdAt: new Date('2024-10-31T22:00:00Z'),
      },
    ]);
    const api = createOrders({ db: database.db, now: () => new Date('2024-11-01T12:00:00Z') });
    expect(
      await api.getStats({ from: '2024-10-31', to: '2024-10-31', trendDays: 2 }),
    ).toMatchObject({
      totalOrders: 3,
      totalRevenue: 600n,
      todayOrders: 0,
      todayRevenue: 0n,
      revenueByPeriod: [{ date: '2024-10-31', revenue: 600n }],
    });
    expect(await api.getStats({ from: '2024-11-01', to: '2024-11-01' })).toMatchObject({
      totalOrders: 1,
      totalRevenue: 400n,
    });
  });
  it('uses one coherent snapshot while new Orders are accepted concurrently', async () => {
    const [product] = await database.db
      .insert(products)
      .values({
        slug: 'orders-stats-concurrent',
        localizedName: { en: 'Concurrent', ar: 'متزامن' },
        localizedDescription: { en: 'Concurrent desc', ar: 'وصف متزامن' },
        localizedLongDescription: { en: '', ar: '' },
        taxCategory: 'standard',
      })
      .returning();
    const [row] = await database.db
      .insert(orders)
      .values({
        orderReference: 'FE-STC001',
        subtotal: '1.00',
        totalAmount: '1.00',
        createdAt: new Date('2024-01-01T08:00:00Z'),
      })
      .returning();
    await database.db.insert(orderItems).values({
      orderId: row.id,
      productId: product.id,
      quantity: 1,
      unitPrice: '1.00',
      lineTotal: '1.00',
    });
    const api = createOrders({ db: database.db, now: () => new Date('2024-01-01T12:00:00Z') });
    await Promise.all([
      (async () => {
        for (let index = 0; index < 30; index++) {
          await database.db.transaction(async (tx) => {
            const [accepted] = await tx
              .insert(orders)
              .values({
                orderReference: `FE-SC${String(index).padStart(4, '0')}`,
                subtotal: '1.00',
                totalAmount: '1.00',
                createdAt: new Date('2024-01-01T08:00:00Z'),
              })
              .returning();
            await tx.insert(orderItems).values({
              orderId: accepted.id,
              productId: product.id,
              quantity: 1,
              unitPrice: '1.00',
              lineTotal: '1.00',
            });
          });
        }
      })(),
      (async () => {
        for (let index = 0; index < 15; index++) {
          const result = await api.getStats({ from: '2024-01-01', to: '2024-01-01' });
          expect(result.totalRevenue).toBe(BigInt(result.totalOrders) * 100n);
          expect(result.todayRevenue).toBe(result.totalRevenue);
          expect(result.topProducts[0].revenue).toBe(result.totalRevenue);
          expect(result.revenueByPeriod[0].revenue).toBe(result.totalRevenue);
          expect(result.ordersByStatus.pending).toBe(result.totalOrders);
        }
      })(),
    ]);
  });
});
