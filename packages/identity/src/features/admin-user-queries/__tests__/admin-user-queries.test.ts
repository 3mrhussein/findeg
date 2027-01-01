import { describe, expect, it, vi } from 'vitest';
import {
  createAdminUserRaw,
  deactivateAdminUserRaw,
  getAdminUsersSnapshotRaw,
  listAdminUserIdsRaw,
  setAdminPermissionOverridesRaw,
  updateAdminUserRaw,
} from '../index';
import type { IdentityExecutor, IdentityTransaction } from '../../database/types';

describe('identity admin-user-queries', () => {
  it('lists distinct admin user ids', async () => {
    const selectDistinct = vi.fn(() => ({
      from: () => Promise.resolve([{ userId: 1 }, { userId: 2 }]),
    }));
    await expect(
      listAdminUserIdsRaw({ selectDistinct } as unknown as IdentityExecutor),
    ).resolves.toEqual([1, 2]);
  });

  it('returns empty snapshot without querying for empty userIds and loads all slices otherwise', async () => {
    const emptySelect = vi.fn();
    await expect(
      getAdminUsersSnapshotRaw([], { select: emptySelect } as unknown as IdentityExecutor),
    ).resolves.toEqual({ users: [], roles: [], permissionOverrides: [] });
    expect(emptySelect).not.toHaveBeenCalled();

    const users = [{ id: 1, email: 'a@example.com' }];
    const roles = [{ userId: 1, roleId: 2, roleCode: 'admin', roleName: 'Admin' }];
    const overrides = [{ userId: 1, permissionCode: 'orders.write', action: 'grant' }];
    const select = vi
      .fn()
      .mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve(users) }) })
      .mockReturnValueOnce({
        from: () => ({ innerJoin: () => ({ where: () => Promise.resolve(roles) }) }),
      })
      .mockReturnValueOnce({
        from: () => ({ innerJoin: () => ({ where: () => Promise.resolve(overrides) }) }),
      });

    await expect(
      getAdminUsersSnapshotRaw([1], { select } as unknown as IdentityExecutor),
    ).resolves.toEqual({ users, roles, permissionOverrides: overrides });
  });

  it('creates an admin user with credentials and optional roles, or throws when insert returns nothing', async () => {
    const returning = vi
      .fn()
      .mockResolvedValueOnce([{ id: 5 }])
      .mockResolvedValueOnce([]);
    const values = vi.fn().mockReturnValue({ returning });
    const insert = vi.fn().mockReturnValue({ values });
    const tx = { insert, rollback: vi.fn() } as unknown as IdentityTransaction;

    await expect(
      createAdminUserRaw(
        { email: 's@example.com', firstName: 'S', lastName: 'A', passwordHash: 'h', roleIds: [1] },
        tx,
      ),
    ).resolves.toBe(5);
    expect(insert).toHaveBeenCalledTimes(3);

    await expect(
      createAdminUserRaw(
        { email: 's@example.com', firstName: 'S', lastName: 'A', passwordHash: 'h', roleIds: [] },
        tx,
      ),
    ).rejects.toThrow('Failed to insert admin user');
  });

  it('updates admin profile/roles, deactivates, and replaces permission overrides', async () => {
    const where = vi.fn().mockResolvedValue(undefined);
    const set = vi.fn(() => ({ where }));
    const update = vi.fn(() => ({ set }));
    const del = vi.fn(() => ({ where }));
    const insert = vi.fn(() => ({ values: vi.fn().mockResolvedValue(undefined) }));
    const tx = { update, delete: del, insert, rollback: vi.fn() } as unknown as IdentityTransaction;

    await updateAdminUserRaw(5, { firstName: 'New', lastName: 'Name' }, tx);
    await updateAdminUserRaw(5, { isActive: false, roleIds: [1, 2] }, tx);
    await updateAdminUserRaw(5, {}, tx);
    await deactivateAdminUserRaw(5, tx);
    await setAdminPermissionOverridesRaw(5, [{ permissionId: 9, action: 'grant' }], 1, tx);
    await setAdminPermissionOverridesRaw(5, [], 1, tx);

    expect(update).toHaveBeenCalledTimes(5);
    expect(del).toHaveBeenCalledTimes(3);
    expect(insert).toHaveBeenCalledTimes(2);
  });
});
