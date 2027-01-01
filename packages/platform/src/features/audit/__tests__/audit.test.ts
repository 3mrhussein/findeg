import { describe, expect, it, vi } from 'vitest';
import { create, getAll, getRecent, listByEntity, record } from '../index';
import type { PlatformExecutor, PlatformTransaction } from '../../../types';

describe('platform audit.record', () => {
  it('inserts an audit log row and returns it', async () => {
    const inserted = {
      id: 1,
      adminUserId: 10,
      entityType: 'FeatureFlag',
      entityId: 'checkout.v2',
      action: 'update',
      oldValues: { enabled: false },
      newValues: { enabled: true },
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
      createdAt: new Date('2027-01-01T00:00:00.000Z'),
    };
    const returning = vi.fn().mockResolvedValue([inserted]);
    const values = vi.fn().mockReturnValue({ returning });
    const insert = vi.fn().mockReturnValue({ values });
    const tx = { insert } as unknown as PlatformTransaction;

    const result = await record(tx, {
      adminUserId: 10,
      entityType: 'FeatureFlag',
      entityId: 'checkout.v2',
      action: 'update',
      oldValues: { enabled: false },
      newValues: { enabled: true },
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
      createdAt: inserted.createdAt,
    });

    expect(result).toEqual(inserted);
    expect(values).toHaveBeenCalledWith({
      adminUserId: 10,
      entityType: 'FeatureFlag',
      entityId: 'checkout.v2',
      action: 'update',
      oldValues: { enabled: false },
      newValues: { enabled: true },
      ipAddress: '127.0.0.1',
      userAgent: 'vitest',
      createdAt: inserted.createdAt,
    });
  });

  it('defaults optional fields to null and throws when insert returns no row', async () => {
    const returning = vi.fn().mockResolvedValue([]);
    const values = vi.fn().mockReturnValue({ returning });
    const insert = vi.fn().mockReturnValue({ values });
    const tx = { insert } as unknown as PlatformTransaction;

    await expect(
      record(tx, { entityType: 'Order', entityId: 'FE-1', action: 'accept' }),
    ).rejects.toThrow('Failed to insert platform.audit_log record');

    expect(values).toHaveBeenCalledWith({
      adminUserId: null,
      entityType: 'Order',
      entityId: 'FE-1',
      action: 'accept',
      oldValues: null,
      newValues: null,
      ipAddress: null,
      userAgent: null,
    });
  });
});

describe('platform audit.listByEntity', () => {
  it('queries audit_log rows for an entity ordered newest first', async () => {
    const entries = [
      {
        id: 2,
        adminUserId: 10,
        entityType: 'order',
        entityId: '42',
        action: 'update_status',
        oldValues: { status: 'pending' },
        newValues: { status: 'confirmed' },
        ipAddress: null,
        userAgent: null,
        createdAt: new Date('2027-01-02T00:00:00.000Z'),
      },
    ];
    const orderBy = vi.fn().mockResolvedValue(entries);
    const where = vi.fn().mockReturnValue({ orderBy });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PlatformExecutor;

    const result = await listByEntity('order', '42', executor);

    expect(result).toEqual(entries);
    expect(select).toHaveBeenCalledOnce();
    expect(where).toHaveBeenCalledOnce();
    expect(orderBy).toHaveBeenCalledOnce();
  });
});

describe('platform audit.create', () => {
  it('inserts an audit log row using the supplied executor and throws invariant error if empty', async () => {
    const inserted = {
      id: 3,
      adminUserId: 7,
      entityType: 'product',
      entityId: '10',
      action: 'create',
      oldValues: null,
      newValues: { name: 'Pen' },
      ipAddress: null,
      userAgent: null,
      createdAt: new Date('2027-01-03T00:00:00.000Z'),
    };
    const returning = vi.fn().mockResolvedValueOnce([inserted]).mockResolvedValueOnce([]);
    const values = vi.fn().mockReturnValue({ returning });
    const insert = vi.fn().mockReturnValue({ values });
    const executor = { insert } as unknown as PlatformExecutor;

    await expect(
      create(
        {
          adminUserId: 7,
          entityType: 'product',
          entityId: '10',
          action: 'create',
          newValues: { name: 'Pen' },
        },
        executor,
      ),
    ).resolves.toEqual(inserted);

    await expect(
      create({ entityType: 'product', entityId: '10', action: 'create' }, executor),
    ).rejects.toThrow('Failed to insert platform.audit_log record');
  });
});

describe('platform audit.getAll', () => {
  it('returns paginated logs and total count with optional filters applied', async () => {
    const entry = {
      id: 5,
      adminUserId: 2,
      entityType: 'variant',
      entityId: '7',
      action: 'update',
      oldValues: null,
      newValues: { onHand: 9 },
      ipAddress: null,
      userAgent: null,
      createdAt: new Date('2027-01-04T00:00:00.000Z'),
    };
    const whereCount = vi.fn().mockResolvedValue([{ count: 14 }]);
    const fromCount = vi.fn().mockReturnValue({ where: whereCount });
    const offset = vi.fn().mockResolvedValue([entry]);
    const limit = vi.fn().mockReturnValue({ offset });
    const orderBy = vi.fn().mockReturnValue({ limit });
    const whereRows = vi.fn().mockReturnValue({ orderBy });
    const fromRows = vi.fn().mockReturnValue({ where: whereRows });
    const select = vi
      .fn()
      .mockReturnValueOnce({ from: fromCount })
      .mockReturnValueOnce({ from: fromRows });
    const executor = { select } as unknown as PlatformExecutor;

    const result = await getAll(
      {
        page: 2,
        limit: 5,
        entityType: 'variant',
        entityId: '7',
        action: 'update',
        adminUserId: 2,
        startDate: new Date('2027-01-01T00:00:00.000Z'),
        endDate: new Date('2027-01-05T00:00:00.000Z'),
      },
      executor,
    );

    expect(result).toEqual({ logs: [entry], total: 14 });
    expect(limit).toHaveBeenCalledWith(5);
    expect(offset).toHaveBeenCalledWith(5);
  });

  it('clamps pagination bounds and handles missing filters and empty count', async () => {
    const whereCount = vi.fn().mockResolvedValue([]);
    const fromCount = vi.fn().mockReturnValue({ where: whereCount });
    const offset = vi.fn().mockResolvedValue([]);
    const limit = vi.fn().mockReturnValue({ offset });
    const orderBy = vi.fn().mockReturnValue({ limit });
    const whereRows = vi.fn().mockReturnValue({ orderBy });
    const fromRows = vi.fn().mockReturnValue({ where: whereRows });
    const select = vi
      .fn()
      .mockReturnValueOnce({ from: fromCount })
      .mockReturnValueOnce({ from: fromRows });
    const executor = { select } as unknown as PlatformExecutor;

    const result = await getAll({ page: 0, limit: 500 }, executor);

    expect(result).toEqual({ logs: [], total: 0 });
    expect(limit).toHaveBeenCalledWith(100);
    expect(offset).toHaveBeenCalledWith(0);
  });
});

describe('platform audit.getRecent', () => {
  it('returns recent entries clamped to 1..100 and optionally filters by entityTypes', async () => {
    const logs = [
      {
        id: 1,
        adminUserId: null,
        entityType: 'order',
        entityId: '1',
        action: 'a',
        oldValues: null,
        newValues: null,
        ipAddress: null,
        userAgent: null,
        createdAt: new Date('2027-01-01T00:00:00.000Z'),
      },
      {
        id: 2,
        adminUserId: null,
        entityType: 'product',
        entityId: '2',
        action: 'b',
        oldValues: null,
        newValues: null,
        ipAddress: null,
        userAgent: null,
        createdAt: new Date('2027-01-02T00:00:00.000Z'),
      },
    ];
    const limitFn = vi.fn().mockResolvedValueOnce(logs).mockResolvedValueOnce(logs);
    const orderBy = vi.fn().mockReturnValue({ limit: limitFn });
    const from = vi.fn().mockReturnValue({ orderBy });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PlatformExecutor;

    expect(await getRecent(200, ['order'], executor)).toEqual([logs[0]]);
    expect(limitFn).toHaveBeenCalledWith(100);

    expect(await getRecent(0, undefined, executor)).toEqual(logs);
    expect(limitFn).toHaveBeenLastCalledWith(1);
  });
});
