import { describe, expect, it, vi } from 'vitest';

const mockDb = vi.hoisted(() => ({
  insert: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('@findeg/db/connection', () => ({ db: mockDb }));

import {
  addCodeHash,
  attemptVerification,
  createRequest,
  findGuestOrder,
  findLiveRequest,
  findOrderIdByReference,
} from '../index';
import type { OrderReadExecutor, OrderTransaction } from '../../../../../helpers/database';

function chainable(result: unknown) {
  const promise = Promise.resolve(result);
  const obj = Object.assign(promise, {
    from: vi.fn(() => obj),
    innerJoin: vi.fn(() => obj),
    where: vi.fn(() => obj),
    limit: vi.fn(() => obj),
    for: vi.fn(() => obj),
    values: vi.fn(() => obj),
    onConflictDoNothing: vi.fn(() => promise),
    set: vi.fn(() => obj),
    returning: vi.fn(() => promise),
  });
  return obj;
}

describe('guest-access queries', () => {
  it('finds guest orders, order IDs, live requests, and creates rate-limited requests', async () => {
    const tx = {
      select: vi
        .fn()
        .mockReturnValueOnce(chainable([{ id: 1, orderReference: 'FE-1' }]))
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ id: 1 }]))
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ id: 1 }]))
        .mockReturnValueOnce(chainable([{ count: 0 }]))
        .mockReturnValueOnce(chainable([{ id: 1 }]))
        .mockReturnValueOnce(chainable([{ count: 3 }])),
      insert: vi
        .fn()
        .mockReturnValueOnce(chainable([{ id: 'req-1' }]))
        .mockReturnValueOnce(chainable([])),
    } as unknown as OrderTransaction;

    expect(await findGuestOrder('FE-1', 'g@example.com', tx)).toEqual({
      id: 1,
      orderReference: 'FE-1',
    });
    expect(await findGuestOrder('FE-999', 'g@example.com', tx)).toBeNull();
    expect(await findOrderIdByReference('FE-1', tx)).toBe(1);
    expect(await findOrderIdByReference('FE-999', tx)).toBeNull();
    expect(await createRequest(1, tx)).toEqual({ id: 'req-1' });
    expect(await createRequest(1, tx)).toBeNull();

    const exec = {
      select: vi
        .fn()
        .mockReturnValueOnce(
          chainable([
            { request: { id: 'req-1' }, orderReference: 'FE-1', guestEmail: 'g@example.com' },
          ]),
        )
        .mockReturnValueOnce(chainable([])),
    } as unknown as OrderReadExecutor;
    expect(await findLiveRequest('req-1', exec)).toEqual({
      id: 'req-1',
      orderReference: 'FE-1',
      guestEmail: 'g@example.com',
    });
    expect(await findLiveRequest('missing', exec)).toBeNull();
  });

  it('stores code hashes and verifies attempts atomically', async () => {
    mockDb.insert.mockReturnValueOnce(chainable(undefined));
    await addCodeHash('req-1', 'hash-1');
    expect(mockDb.insert).toHaveBeenCalledOnce();

    const txMatch = {
      select: vi
        .fn()
        .mockReturnValueOnce(chainable([{ id: 'req-1' }]))
        .mockReturnValueOnce(chainable([{ codeHash: 'hash-1' }])),
      update: vi.fn().mockReturnValue(chainable(undefined)),
    };
    mockDb.transaction.mockImplementationOnce((fn: (tx: unknown) => Promise<boolean>) =>
      fn(txMatch),
    );
    expect(await attemptVerification(1, (_id, hashes) => hashes.includes('hash-1'))).toBe(true);

    const txMiss = {
      select: vi
        .fn()
        .mockReturnValueOnce(chainable([{ id: 'req-1' }]))
        .mockReturnValueOnce(chainable([{ codeHash: 'hash-1' }])),
      update: vi.fn().mockReturnValue(chainable(undefined)),
    };
    mockDb.transaction.mockImplementationOnce((fn: (tx: unknown) => Promise<boolean>) =>
      fn(txMiss),
    );
    expect(await attemptVerification(1, () => false)).toBe(false);
  });
});
