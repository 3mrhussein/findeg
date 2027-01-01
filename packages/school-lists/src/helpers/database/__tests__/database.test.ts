import { describe, expect, it, vi } from 'vitest';

const mockDb = { select: vi.fn() };
vi.mock('@findeg/db/connection', () => ({ db: mockDb }));

import {
  resolveSchoolListDatabase,
  resolveSchoolListExecutor,
  type SchoolSupplyListReadExecutor,
} from '../index';

describe('resolveSchoolListExecutor', () => {
  it('returns the caller-supplied executor and lazily loads the default DB when omitted', async () => {
    const executor = { select: vi.fn() } as unknown as SchoolSupplyListReadExecutor;
    expect(await resolveSchoolListExecutor(executor)).toBe(executor);
    expect(await resolveSchoolListDatabase()).toBe(mockDb);
    expect(await resolveSchoolListExecutor()).toBe(mockDb);
  });
});
