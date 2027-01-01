import { describe, expect, it, vi } from 'vitest';
import { create, getAll, getUnread, getUnreadCount, markAllRead, markRead } from '../index';
import type { PlatformExecutor } from '../../../types';

describe('platform notifications', () => {
  it('inserts a notification record through the provided executor', async () => {
    const values = vi.fn().mockResolvedValue(undefined);
    const insert = vi.fn().mockReturnValue({ values });
    const executor = { insert } as unknown as PlatformExecutor;
    const input = {
      userId: 7,
      titleEn: 'Order shipped',
      titleAr: 'تم شحن الطلب',
      bodyEn: 'Your order is on the way',
      bodyAr: 'طلبك في الطريق',
      actionUrl: '/orders/FE-1',
      type: 'order_status',
      isRead: false,
      createdAt: new Date('2027-01-01T00:00:00.000Z'),
    };

    await create(input, executor);

    expect(insert).toHaveBeenCalledTimes(1);
    expect(values).toHaveBeenCalledWith(input);
  });

  it('marks one notification or all unread notifications as read', async () => {
    const where = vi.fn().mockResolvedValue(undefined);
    const set = vi.fn().mockReturnValue({ where });
    const update = vi.fn().mockReturnValue({ set });
    const executor = { update } as unknown as PlatformExecutor;

    await markRead(11, 7, executor);
    await markAllRead(7, executor);

    expect(update).toHaveBeenCalledTimes(2);
    expect(set).toHaveBeenNthCalledWith(1, { isRead: true });
    expect(set).toHaveBeenNthCalledWith(2, { isRead: true });
    expect(where).toHaveBeenCalledTimes(2);
  });

  it('lists latest unread notifications with default and explicit limits', async () => {
    const rows = [{ id: 1, userId: 7, isRead: false }];
    const limit = vi.fn().mockResolvedValue(rows);
    const orderBy = vi.fn().mockReturnValue({ limit });
    const where = vi.fn().mockReturnValue({ orderBy });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PlatformExecutor;

    await expect(getUnread(7, undefined, executor)).resolves.toEqual(rows);
    expect(limit).toHaveBeenLastCalledWith(5);

    await expect(getUnread(7, 10, executor)).resolves.toEqual(rows);
    expect(limit).toHaveBeenLastCalledWith(10);
  });

  it('paginates notifications with optional unread-only filtering', async () => {
    const rows = [{ id: 2, userId: 7, isRead: false }];
    const offset = vi.fn().mockResolvedValue(rows);
    const limit = vi.fn().mockReturnValue({ offset });
    const orderBy = vi.fn().mockReturnValue({ limit });
    const where = vi.fn().mockReturnValue({ orderBy });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PlatformExecutor;

    await expect(getAll(7, 2, 20, false, executor)).resolves.toEqual(rows);
    expect(limit).toHaveBeenLastCalledWith(20);
    expect(offset).toHaveBeenLastCalledWith(20);

    await expect(getAll(7, 1, 10, true, executor)).resolves.toEqual(rows);
    expect(limit).toHaveBeenLastCalledWith(10);
    expect(offset).toHaveBeenLastCalledWith(0);
  });

  it('returns the unread count or zero when no row is returned', async () => {
    const where = vi
      .fn()
      .mockResolvedValueOnce([{ val: 4 }])
      .mockResolvedValueOnce([]);
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PlatformExecutor;

    await expect(getUnreadCount(7, executor)).resolves.toBe(4);
    await expect(getUnreadCount(7, executor)).resolves.toBe(0);
  });
});
