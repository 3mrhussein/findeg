import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOrders } from '../../../helpers';
import { fakeDatabase } from '../../../__tests__/fixture';

const catalogMocks = vi.hoisted(() => ({ getProductsByIds: vi.fn() }));
vi.mock('@findeg/catalog', () => catalogMocks);

const instant = new Date('2026-10-14T08:00:00Z');

describe('Order statistics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    catalogMocks.getProductsByIds.mockResolvedValue([]);
  });

  it('summarises totals, status counts, the revenue trend and top products', async () => {
    catalogMocks.getProductsByIds.mockResolvedValueOnce([
      { id: 3, localizedName: { en: 'Notebook' } },
    ]);
    const fake = fakeDatabase(
      [{ totalOrders: 3, revenue: '300.00', todayOrders: 1, todayRevenue: '100.00' }],
      [
        { status: 'pending', count: 2 },
        { status: 'delivered', count: 1 },
      ],
      [
        { date: '2026-10-13', revenue: '0.00' },
        { date: '2026-10-14', revenue: '300.00' },
      ],
      [{ productId: 3, sold: 2, revenue: '100.00' }],
    );
    const stats = await createOrders({ db: fake.db as never, now: () => instant }).getStats({
      from: '2026-10-01',
      to: '2026-10-14',
      trendDays: 2,
      topProductsLimit: 1,
    });
    expect(stats).toEqual({
      currency: 'EGP',
      timezone: 'Africa/Cairo',
      totalOrders: 3,
      totalRevenue: 30_000n,
      todayOrders: 1,
      todayRevenue: 10_000n,
      ordersByStatus: {
        pending: 2,
        confirmed: 0,
        processing: 0,
        shipped: 0,
        delivered: 1,
        cancelled: 0,
        refunded: 0,
      },
      revenueByPeriod: [
        { date: '2026-10-13', revenue: 0n },
        { date: '2026-10-14', revenue: 30_000n },
      ],
      topProducts: [{ id: 3, name: 'Notebook', sold: 2, revenue: 10_000n }],
    });
  });

  it('runs the statistics in one read-only repeatable-read transaction using typed Drizzle queries', async () => {
    const fake = fakeDatabase(
      [{ totalOrders: 0, revenue: '0', todayOrders: 0, todayRevenue: '0' }],
      [],
      [],
      [],
    );
    const stats = await createOrders({ db: fake.db as never, now: () => instant }).getStats();
    expect(stats.totalRevenue).toBe(0n);
    expect(stats.revenueByPeriod).toHaveLength(30);
    expect(stats.revenueByPeriod.every((point) => point.revenue === 0n)).toBe(true);
    expect(stats.topProducts).toEqual([]);
    expect(fake.callsTo('execute')).toHaveLength(0);
  });

  it('rejects an invalid date range before reading the database', async () => {
    await expect(
      createOrders({ db: fakeDatabase().db as never }).getStats({
        from: '2026-10-02',
        to: '2026-10-01',
      }),
    ).rejects.toMatchObject({ name: 'ZodError' });
  });
});

describe('Order statistics live filter', () => {
  it('counts only live Order statuses when liveOnly is requested', async () => {
    const fake = fakeDatabase(
      [{ totalOrders: 1, revenue: '100.00', todayOrders: 0, todayRevenue: '0.00' }],
      [{ status: 'confirmed', count: 1 }],
      [{ date: '2026-10-14', revenue: '100.00' }],
      [],
    );
    const stats = await createOrders({ db: fake.db as never, now: () => instant }).getStats({
      trendDays: 1,
      liveOnly: true,
    });
    expect(stats.totalRevenue).toBe(10_000n);
    expect(stats.revenueByPeriod).toEqual([{ date: '2026-10-14', revenue: 10_000n }]);
    expect(fake.pendingReads()).toBe(0);
  });

  it('handles future start dates and skips top products missing from catalog', async () => {
    const fake = fakeDatabase(
      [],
      [],
      [
        { productId: null, sold: 1, revenue: '10.00' },
        { productId: 99, sold: 2, revenue: '20.00' },
      ],
    );
    const stats = await createOrders({ db: fake.db as never, now: () => instant }).getStats({
      from: '2026-11-01',
      to: '2026-11-05',
      trendDays: 5,
    });
    expect(stats.revenueByPeriod).toEqual([]);
    expect(stats.topProducts).toEqual([]);
  });
});
