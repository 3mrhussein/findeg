import { describe, expect, it, vi } from 'vitest';
import { get, list, set } from '../index';
import type { PlatformExecutor } from '../../../types';

describe('platform flags', () => {
  it('returns stored boolean or false when flag key is missing', async () => {
    const where = vi
      .fn()
      .mockResolvedValueOnce([{ enabled: true }])
      .mockResolvedValueOnce([]);
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PlatformExecutor;

    expect(await get('new-checkout', executor)).toBe(true);
    expect(await get('unknown-flag', executor)).toBe(false);
  });

  it('upserts a flag with explicit and defaulted fields', async () => {
    const now = new Date('2027-01-01T00:00:00.000Z');
    const row = {
      id: 1,
      key: 'new-checkout',
      enabled: true,
      description: 'Roll out v2 checkout',
      updatedByUserId: 5,
      createdAt: now,
      updatedAt: now,
    };
    const returning = vi.fn().mockResolvedValueOnce([row]).mockResolvedValueOnce([]);
    const onConflictDoUpdate = vi.fn().mockReturnValue({ returning });
    const values = vi.fn().mockReturnValue({ onConflictDoUpdate });
    const insert = vi.fn().mockReturnValue({ values });
    const executor = { insert } as unknown as PlatformExecutor;

    expect(
      await set(
        {
          key: 'new-checkout',
          enabled: true,
          description: 'Roll out v2 checkout',
          updatedByUserId: 5,
          now,
        },
        executor,
      ),
    ).toEqual(row);

    await expect(set({ key: 'missing-row', enabled: false }, executor)).rejects.toThrow(
      'Failed to upsert feature flag "missing-row"',
    );
  });

  it('lists feature flags ordered by key', async () => {
    const rows = [
      { id: 1, key: 'alpha', enabled: true },
      { id: 2, key: 'beta', enabled: false },
    ];
    const orderBy = vi.fn().mockResolvedValue(rows);
    const from = vi.fn().mockReturnValue({ orderBy });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PlatformExecutor;

    expect(await list(executor)).toEqual(rows);
  });
});
