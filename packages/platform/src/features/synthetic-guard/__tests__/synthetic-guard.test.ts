import { describe, expect, it, vi } from 'vitest';
import { assertSyntheticDataMarker } from '../index';
import type { PlatformExecutor } from '../../../types';

function mockExecutorWithRows(rows: unknown[]): PlatformExecutor {
  const limit = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ limit });
  const from = vi.fn().mockReturnValue({ where });
  const select = vi.fn().mockReturnValue({ from });
  return { select } as unknown as PlatformExecutor;
}

describe('assertSyntheticDataMarker', () => {
  it('no-ops outside staging without querying the database', async () => {
    const select = vi.fn();
    const executor = { select } as unknown as PlatformExecutor;

    await assertSyntheticDataMarker(executor, 'local');
    await assertSyntheticDataMarker(executor, 'production');
    await assertSyntheticDataMarker(executor, undefined);

    expect(select).not.toHaveBeenCalled();
  });

  it('passes in staging when the valid singleton staging marker row exists', async () => {
    const executor = mockExecutorWithRows([{ id: 1, appEnv: 'staging' }]);

    await expect(assertSyntheticDataMarker(executor, 'staging')).resolves.toBeUndefined();
  });

  it('throws a crisp non-PII error in staging when the marker row is missing', async () => {
    const executor = mockExecutorWithRows([]);

    await expect(assertSyntheticDataMarker(executor, 'staging')).rejects.toThrow(
      /platform\.synthetic_data_marker/,
    );
  });

  it('throws a crisp non-PII error when querying the marker table fails', async () => {
    const limit = vi
      .fn()
      .mockRejectedValue(new Error('postgres://secret@host/db relation missing'));
    const where = vi.fn().mockReturnValue({ limit });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PlatformExecutor;

    try {
      await assertSyntheticDataMarker(executor, 'staging');
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      const message = (error as Error).message;
      expect(message).toMatch(/platform\.synthetic_data_marker/);
      expect(message).not.toMatch(/secret|postgres:\/\//);
    }
  });
});
