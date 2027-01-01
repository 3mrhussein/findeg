import { describe, expect, it, vi } from 'vitest';
import { getPaymentMethodsByUserId } from '../index';
import type { PaymentsReadExecutor } from '../../../helpers/database';

describe('getPaymentMethodsByUserId', () => {
  it('queries payments.payment_methods for the user ordered by default then id', async () => {
    const rows = [
      {
        id: 1,
        userId: 42,
        provider: 'cod',
        tokenReference: 'tok_1',
        displayLabel: 'Cash on delivery',
        isDefault: true,
        createdAt: new Date('2027-01-01T00:00:00.000Z'),
        updatedAt: new Date('2027-01-01T00:00:00.000Z'),
      },
    ];
    const orderBy = vi.fn().mockResolvedValue(rows);
    const where = vi.fn().mockReturnValue({ orderBy });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    const executor = { select } as unknown as PaymentsReadExecutor;

    const result = await getPaymentMethodsByUserId(42, executor);

    expect(result).toEqual(rows);
    expect(select).toHaveBeenCalledOnce();
    expect(where).toHaveBeenCalledOnce();
    expect(orderBy).toHaveBeenCalledOnce();
  });
});
