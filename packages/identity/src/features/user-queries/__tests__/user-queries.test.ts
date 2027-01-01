import { describe, expect, it, vi } from 'vitest';
import {
  create,
  findPasswordCredentials,
  getAuthorizationContext,
  getByEmail,
  getByEmailWithPassword,
  getById,
  getUserById,
  getUsersByIds,
  update,
  upsertPasswordCredentials,
} from '../index';
import type { IdentityExecutor, IdentityTransaction } from '../../database/types';

function makeSelectChain(result: unknown) {
  const limit = vi.fn().mockResolvedValue(result);
  const where = vi.fn().mockReturnValue(Object.assign(Promise.resolve(result), { limit }));
  const innerJoin2 = vi.fn().mockReturnValue({ where });
  const innerJoin = vi.fn().mockReturnValue({ where, innerJoin: innerJoin2 });
  const leftJoin = vi.fn().mockReturnValue({ where });
  const from = vi.fn().mockReturnValue({ where, innerJoin, leftJoin });
  const select = vi.fn().mockReturnValue({ from });
  return { select, from, where, limit, innerJoin, innerJoin2, leftJoin };
}

describe('identity user-queries', () => {
  it('reads single and batched users without cross-schema joins', async () => {
    const user = { id: 1, email: 'a@example.com' };
    const single = makeSelectChain([user]);
    await expect(getUserById(single as unknown as IdentityExecutor, 1)).resolves.toEqual(user);
    await expect(getById(1, single as unknown as IdentityExecutor)).resolves.toEqual(user);

    const empty = makeSelectChain([]);
    await expect(getUserById(empty as unknown as IdentityExecutor, 2)).resolves.toBeNull();
    const emptyBatch = makeSelectChain([]);
    await expect(getUsersByIds(emptyBatch as unknown as IdentityExecutor, [])).resolves.toEqual([]);
    expect(emptyBatch.select).not.toHaveBeenCalled();

    const batch = makeSelectChain([user]);
    await expect(getUsersByIds(batch as unknown as IdentityExecutor, [1, 2])).resolves.toEqual([
      user,
    ]);
  });

  it('reads user by email and with optional password hash', async () => {
    const user = { id: 3, email: 'u@example.com' };
    const byEmail = makeSelectChain([user]);
    await expect(
      getByEmail('u@example.com', byEmail as unknown as IdentityExecutor),
    ).resolves.toEqual(user);
    const byEmailEmpty = makeSelectChain([]);
    await expect(
      getByEmail('none@example.com', byEmailEmpty as unknown as IdentityExecutor),
    ).resolves.toBeNull();

    const withPw = makeSelectChain([{ user, passwordHash: 'hash' }]);
    await expect(
      getByEmailWithPassword('u@example.com', withPw as unknown as IdentityExecutor),
    ).resolves.toEqual({ ...user, password: 'hash' });

    const withoutPw = makeSelectChain([{ user, passwordHash: null }]);
    await expect(
      getByEmailWithPassword('u@example.com', withoutPw as unknown as IdentityExecutor),
    ).resolves.toEqual({ ...user, password: null });

    const missing = makeSelectChain([]);
    await expect(
      getByEmailWithPassword('none@example.com', missing as unknown as IdentityExecutor),
    ).resolves.toBeNull();
  });

  it('finds password credentials or returns null', async () => {
    const now = new Date('2027-01-01T00:00:00.000Z');
    const row = {
      userId: 5,
      passwordHash: 'h',
      hashStrategy: 'bcrypt',
      createdAt: now,
      updatedAt: now,
    };
    const found = makeSelectChain([row]);
    await expect(findPasswordCredentials(5, found as unknown as IdentityExecutor)).resolves.toEqual(
      row,
    );

    const missing = makeSelectChain([]);
    await expect(
      findPasswordCredentials(99, missing as unknown as IdentityExecutor),
    ).resolves.toBeNull();
  });

  it('resolves authorization context with grants, revocations, org scope, and error fallback', async () => {
    const select = vi
      .fn()
      .mockReturnValueOnce({
        from: () => ({
          innerJoin: () => ({
            where: () =>
              Promise.resolve([{ roleCode: 'manager', scope: 'organization', organizationId: 42 }]),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          innerJoin: () => ({
            innerJoin: () => ({
              where: () =>
                Promise.resolve([
                  { permissionCode: 'orders.read' },
                  { permissionCode: 'orders.delete' },
                ]),
            }),
          }),
        }),
      })
      .mockReturnValueOnce({
        from: () => ({
          innerJoin: () => ({
            where: () =>
              Promise.resolve([
                { permissionCode: 'orders.export', action: 'grant' },
                { permissionCode: 'orders.delete', action: 'revoke' },
                { permissionCode: '', action: 'grant' },
              ]),
          }),
        }),
      });

    await expect(
      getAuthorizationContext(1, { select } as unknown as IdentityExecutor),
    ).resolves.toEqual({
      activeRoleIds: ['manager'],
      permissionCodes: ['orders.read', 'orders.export'],
      organizationId: '42',
    });

    const failing = {
      select: vi.fn(() => {
        throw new Error('boom');
      }),
    } as unknown as IdentityExecutor;
    await expect(getAuthorizationContext(1, failing)).resolves.toEqual({
      activeRoleIds: [],
      permissionCodes: [],
    });
  });

  it('creates and updates users and throws when no row is returned', async () => {
    const created = { id: 10, email: 'new@example.com', portalRole: 'customer' };
    const insertReturning = vi.fn().mockResolvedValueOnce([created]).mockResolvedValueOnce([]);
    const insertExecutor = {
      insert: vi.fn(() => ({ values: () => ({ returning: insertReturning }) })),
    } as unknown as IdentityExecutor;

    await expect(create({ email: 'new@example.com' }, insertExecutor)).resolves.toEqual(created);
    await expect(create({ email: 'missing@example.com' }, insertExecutor)).rejects.toThrow(
      'Failed to create user',
    );

    const updated = { id: 10, isActive: false };
    const updateReturning = vi
      .fn()
      .mockResolvedValueOnce([updated])
      .mockResolvedValueOnce([updated])
      .mockResolvedValueOnce([]);
    const updateExecutor = {
      update: vi.fn(() => ({ set: () => ({ where: () => ({ returning: updateReturning }) }) })),
    } as unknown as IdentityExecutor;

    await expect(update(10, { firstName: 'A' }, updateExecutor)).resolves.toEqual(updated);
    await expect(update(10, { isActive: false }, updateExecutor)).resolves.toEqual(updated);
    await expect(update(999, { isActive: false }, updateExecutor)).rejects.toThrow(
      'User 999 not found for update',
    );
  });

  it('upserts password credentials and bumps authorizationVersion unless initial', async () => {
    const onConflictDoUpdate = vi.fn().mockResolvedValue(undefined);
    const insert = vi.fn(() => ({ values: () => ({ onConflictDoUpdate }) }));
    const where = vi.fn().mockResolvedValue(undefined);
    const updateFn = vi.fn(() => ({ set: () => ({ where }) }));
    const tx = {
      insert,
      update: updateFn,
      rollback: vi.fn(),
    } as unknown as IdentityTransaction;

    await upsertPasswordCredentials(
      7,
      { passwordHash: 'h', hashStrategy: 'bcrypt' },
      { isInitialCredential: true },
      tx,
    );
    expect(updateFn).not.toHaveBeenCalled();

    await upsertPasswordCredentials(7, { passwordHash: 'h2', hashStrategy: 'argon2' }, {}, tx);
    expect(updateFn).toHaveBeenCalledTimes(1);
  });
});
