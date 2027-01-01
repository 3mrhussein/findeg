import { describe, expect, it, vi } from 'vitest';
import { getDiscountRulesByIds, listActiveDiscountRules } from '../index';
import type { PricingReadExecutor } from '../../../helpers/database';

describe('pricing discount-rules', () => {
  it('returns an empty array for empty IDs without querying', async () => {
    const select = vi.fn();
    const executor = { select } as unknown as PricingReadExecutor;
    expect(await getDiscountRulesByIds([], executor)).toEqual([]);
    expect(select).not.toHaveBeenCalled();
  });

  it('queries discount rules by IDs ordered by id', async () => {
    const rows = [{ id: 1, code: 'SAVE10' }];
    const orderBy = vi.fn().mockResolvedValue(rows);
    const where = vi.fn().mockReturnValue({ orderBy });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PricingReadExecutor;

    expect(await getDiscountRulesByIds([1, 2], executor)).toEqual(rows);
    expect(select).toHaveBeenCalledOnce();
    expect(orderBy).toHaveBeenCalledOnce();
  });

  it('lists active discount rules valid at the given instant', async () => {
    const rows = [{ id: 3, code: 'BACK2SCHOOL' }];
    const orderBy = vi.fn().mockResolvedValue(rows);
    const where = vi.fn().mockReturnValue({ orderBy });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PricingReadExecutor;

    expect(await listActiveDiscountRules(new Date('2027-01-01T00:00:00.000Z'), executor)).toEqual(
      rows,
    );
    expect(select).toHaveBeenCalledOnce();
    expect(where).toHaveBeenCalledOnce();
    expect(orderBy).toHaveBeenCalledOnce();
  });
});
