import { describe, expect, it, vi } from 'vitest';
import {
  claimKey,
  findByScopeAndKey,
  isScopeKeyConflict,
  recordSuccess,
  ScopeKeyConflictError,
} from '../index';
import type { OrderReadExecutor, OrderTransaction } from '../../../../../helpers/database';

function chainable(result: unknown) {
  const promise = Promise.resolve(result);
  const obj = Object.assign(promise, {
    from: vi.fn(() => obj),
    where: vi.fn(() => obj),
    limit: vi.fn(() => obj),
    values: vi.fn(() => obj),
    onConflictDoUpdate: vi.fn(() => obj),
    set: vi.fn(() => obj),
    returning: vi.fn(() => promise),
  });
  return obj;
}

describe('checkout-idempotency queries', () => {
  it('recognizes scope/key conflicts across cause chains', () => {
    expect(isScopeKeyConflict(new ScopeKeyConflictError())).toBe(true);
    expect(
      isScopeKeyConflict({
        cause: { code: '23505', constraint_name: 'uq_checkout_idempotency_scope_key' },
      }),
    ).toBe(true);
    expect(isScopeKeyConflict({ code: '23505', constraint_name: 'other' })).toBe(false);
    expect(isScopeKeyConflict(null)).toBe(false);
  });

  it('finds, claims, and records checkout idempotency keys', async () => {
    const exec = {
      select: vi.fn().mockReturnValue(chainable([{ id: 1 }])),
    } as unknown as OrderReadExecutor;
    expect(await findByScopeAndKey('s', 'k', exec)).toEqual({ id: 1 });

    const tx = {
      insert: vi.fn().mockReturnValue(chainable([{ id: 1 }])),
      update: vi.fn().mockReturnValue(chainable([{ id: 1 }])),
    } as unknown as OrderTransaction;
    expect(await claimKey({ scope: 's', key: 'k', fingerprint: 'f' }, tx)).toEqual({ id: 1 });
    expect(
      await recordSuccess(1, { orderId: 2, orderReference: 'FE-2', response: {} as never }, tx),
    ).toEqual({ id: 1 });

    const emptyTx = {
      insert: vi.fn().mockReturnValue(chainable([])),
      update: vi.fn().mockReturnValue(chainable([])),
    } as unknown as OrderTransaction;
    await expect(claimKey({ scope: 's', key: 'k', fingerprint: 'f' }, emptyTx)).rejects.toThrow(
      ScopeKeyConflictError,
    );
    await expect(
      recordSuccess(1, { orderId: 2, orderReference: 'FE-2', response: {} as never }, emptyTx),
    ).rejects.toThrow('Failed to update');
  });
});
