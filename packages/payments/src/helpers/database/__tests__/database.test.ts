import { describe, expect, it, vi } from 'vitest';

const mockDb = { select: vi.fn() };
vi.mock('@findeg/db/connection', () => ({ db: mockDb }));

import {
  resolvePaymentsDatabase,
  resolvePaymentsExecutor,
  type PaymentsReadExecutor,
} from '../index';

describe('resolvePaymentsExecutor', () => {
  it('returns the caller-supplied executor and lazily loads the default DB when omitted', async () => {
    const executor = { select: vi.fn() } as unknown as PaymentsReadExecutor;
    expect(await resolvePaymentsExecutor(executor)).toBe(executor);
    expect(await resolvePaymentsDatabase()).toBe(mockDb);
    expect(await resolvePaymentsExecutor()).toBe(mockDb);
  });
});
