import { describe, expect, it, vi } from 'vitest';

const mockDb = { select: vi.fn() };
vi.mock('@findeg/db/connection', () => ({ db: mockDb }));

import { resolvePricingDatabase, resolvePricingExecutor, type PricingReadExecutor } from '../index';

describe('resolvePricingExecutor', () => {
  it('returns the caller-supplied executor and lazily loads the default DB when omitted', async () => {
    const executor = { select: vi.fn() } as unknown as PricingReadExecutor;
    expect(await resolvePricingExecutor(executor)).toBe(executor);
    expect(await resolvePricingDatabase()).toBe(mockDb);
    expect(await resolvePricingExecutor()).toBe(mockDb);
  });
});
