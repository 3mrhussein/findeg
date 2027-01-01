import { describe, expect, it, vi } from 'vitest';
import { record } from '../index';
import type { PlatformTransaction } from '../../../types';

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
