import { describe, expect, it, vi } from 'vitest';
import {
  createRoleRaw,
  deleteRoleRaw,
  getAdminRolesSnapshotRaw,
  getRoleUserCountRaw,
  listPermissionItemsRaw,
  listRoleIdsRaw,
  updateRolePermissionsRaw,
} from '../index';
import type { IdentityExecutor, IdentityTransaction } from '../../database/types';

describe('identity admin-role-queries', () => {
  it('lists role ids and permission catalogue items', async () => {
    const roleSelect = vi.fn(() => ({
      from: () => ({ orderBy: () => Promise.resolve([{ id: 1 }, { id: 3 }]) }),
    }));
    await expect(
      listRoleIdsRaw({ select: roleSelect } as unknown as IdentityExecutor),
    ).resolves.toEqual([1, 3]);

    const permRows = [{ id: 7, code: 'catalog.write', name: 'Write' }];
    const permSelect = vi.fn(() => ({
      from: () => ({ orderBy: () => Promise.resolve(permRows) }),
    }));
    await expect(
      listPermissionItemsRaw({ select: permSelect } as unknown as IdentityExecutor),
    ).resolves.toEqual(permRows);
  });

  it('returns empty snapshot for empty roleIds and enriches non-empty ids', async () => {
    const emptySelect = vi.fn();
    await expect(
      getAdminRolesSnapshotRaw([], { select: emptySelect } as unknown as IdentityExecutor),
    ).resolves.toEqual({ roles: [], permissions: [], userCounts: [] });
    expect(emptySelect).not.toHaveBeenCalled();

    const roles = [{ id: 1, code: 'admin', name: 'Admin' }];
    const perms = [{ roleId: 1, permissionId: 7, permissionCode: 'c.w', permissionName: 'Write' }];
    const counts = [{ roleId: 1, userCount: 4 }];
    const select = vi
      .fn()
      .mockReturnValueOnce({
        from: () => ({ where: () => ({ orderBy: () => Promise.resolve(roles) }) }),
      })
      .mockReturnValueOnce({
        from: () => ({ innerJoin: () => ({ where: () => Promise.resolve(perms) }) }),
      })
      .mockReturnValueOnce({
        from: () => ({ where: () => ({ groupBy: () => Promise.resolve(counts) }) }),
      });

    await expect(
      getAdminRolesSnapshotRaw([1], { select } as unknown as IdentityExecutor),
    ).resolves.toEqual({
      roles,
      permissions: perms,
      userCounts: [{ roleId: 1, userCount: 4 }],
    });
  });

  it('creates roles with optional permissions and throws when insert returns nothing', async () => {
    const returning = vi
      .fn()
      .mockResolvedValueOnce([{ id: 4 }])
      .mockResolvedValueOnce([]);
    const insert = vi.fn(() => ({ values: () => ({ returning }) }));
    const tx = { insert, rollback: vi.fn() } as unknown as IdentityTransaction;

    await expect(createRoleRaw('ops', 'Ops', [1, 2], tx)).resolves.toBe(4);
    expect(insert).toHaveBeenCalledTimes(2);
    await expect(createRoleRaw('bad', 'Bad', [], tx)).rejects.toThrow('Failed to insert role');
  });

  it('updates role permissions and advances affected users', async () => {
    const where = vi.fn().mockResolvedValue(undefined);
    const del = vi.fn(() => ({ where }));
    const insert = vi.fn(() => ({ values: vi.fn().mockResolvedValue(undefined) }));
    const update = vi.fn(() => ({ set: () => ({ where }) }));
    const selectDistinct = vi
      .fn()
      .mockReturnValueOnce({
        from: () => ({ where: () => Promise.resolve([{ userId: 1 }, { userId: 2 }]) }),
      })
      .mockReturnValueOnce({
        from: () => ({ where: () => Promise.resolve([]) }),
      });
    const tx = {
      delete: del,
      insert,
      update,
      selectDistinct,
      rollback: vi.fn(),
    } as unknown as IdentityTransaction;

    await updateRolePermissionsRaw(4, [7], tx);
    await updateRolePermissionsRaw(4, [], tx);
    expect(update).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it('deletes a role and returns its assigned user count', async () => {
    const where = vi.fn().mockResolvedValue(undefined);
    const del = vi.fn(() => ({ where }));
    await deleteRoleRaw(4, { delete: del } as unknown as IdentityExecutor);
    expect(del).toHaveBeenCalledTimes(1);

    const select = vi
      .fn()
      .mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve([{ userCount: 3 }]) }) })
      .mockReturnValueOnce({ from: () => ({ where: () => Promise.resolve([]) }) });
    await expect(getRoleUserCountRaw(4, { select } as unknown as IdentityExecutor)).resolves.toBe(
      3,
    );
    await expect(getRoleUserCountRaw(4, { select } as unknown as IdentityExecutor)).resolves.toBe(
      0,
    );
  });
});
