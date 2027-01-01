import { count, eq, inArray } from 'drizzle-orm';
import { permissions, rolePermissions, roles, userRoles, users } from '@findeg/db/schema/identity';
import {
  advanceAuthorizationVersion,
  resolveIdentityExecutor,
  withIdentityTransaction,
  type IdentityExecutor,
} from '../database';

export interface AdminRoleRowRaw {
  id: number;
  code: string;
  name: string;
}

export interface AdminRolePermissionRowRaw {
  roleId: number;
  permissionId: number;
  permissionCode: string;
  permissionName: string;
}

export interface AdminRoleUserCountRowRaw {
  roleId: number;
  userCount: number;
}

export interface PermissionItemRaw {
  id: number;
  code: string;
  name: string;
}

export interface AdminRolesSnapshotRaw {
  roles: AdminRoleRowRaw[];
  permissions: AdminRolePermissionRowRaw[];
  userCounts: AdminRoleUserCountRowRaw[];
}

export async function listRoleIdsRaw(executor?: IdentityExecutor): Promise<number[]> {
  const db = await resolveIdentityExecutor(executor);
  const rows = await db.select({ id: roles.id }).from(roles).orderBy(roles.id);
  return rows.map((row) => row.id);
}

export async function getAdminRolesSnapshotRaw(
  roleIds: number[],
  executor?: IdentityExecutor,
): Promise<AdminRolesSnapshotRaw> {
  if (roleIds.length === 0) {
    return {
      roles: [],
      permissions: [],
      userCounts: [],
    };
  }

  const db = await resolveIdentityExecutor(executor);
  const [roleRows, permissionRows, userCountRows] = await Promise.all([
    db
      .select({
        id: roles.id,
        code: roles.code,
        name: roles.name,
      })
      .from(roles)
      .where(inArray(roles.id, roleIds))
      .orderBy(roles.id),
    db
      .select({
        roleId: rolePermissions.roleId,
        permissionId: permissions.id,
        permissionCode: permissions.code,
        permissionName: permissions.name,
      })
      .from(rolePermissions)
      .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
      .where(inArray(rolePermissions.roleId, roleIds)),
    db
      .select({
        roleId: userRoles.roleId,
        userCount: count(),
      })
      .from(userRoles)
      .where(inArray(userRoles.roleId, roleIds))
      .groupBy(userRoles.roleId),
  ]);

  return {
    roles: roleRows,
    permissions: permissionRows,
    userCounts: userCountRows.map((row) => ({
      roleId: row.roleId,
      userCount: row.userCount,
    })),
  };
}

export async function listPermissionItemsRaw(
  executor?: IdentityExecutor,
): Promise<PermissionItemRaw[]> {
  const db = await resolveIdentityExecutor(executor);
  return db
    .select({
      id: permissions.id,
      code: permissions.code,
      name: permissions.name,
    })
    .from(permissions)
    .orderBy(permissions.id);
}

export async function createRoleRaw(
  code: string,
  name: string,
  permissionIds: number[],
  executor?: IdentityExecutor,
): Promise<number> {
  return withIdentityTransaction(executor, async (tx) => {
    const inserted = await tx.insert(roles).values({ code, name }).returning({ id: roles.id });
    const newRole = inserted.at(0);
    if (!newRole) {
      throw new Error('Failed to insert role');
    }

    if (permissionIds.length > 0) {
      await tx.insert(rolePermissions).values(
        permissionIds.map((permissionId) => ({
          roleId: newRole.id,
          permissionId,
        })),
      );
    }

    return newRole.id;
  });
}

export async function updateRolePermissionsRaw(
  roleId: number,
  permissionIds: number[],
  executor?: IdentityExecutor,
): Promise<void> {
  await withIdentityTransaction(executor, async (tx) => {
    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));

    if (permissionIds.length > 0) {
      await tx.insert(rolePermissions).values(
        permissionIds.map((permissionId) => ({
          roleId,
          permissionId,
        })),
      );
    }

    // Query after the permission write: a concurrent role assignment either appears
    // here and is advanced with this mutation, or advances its User independently.
    const affectedUsers = await tx
      .selectDistinct({ userId: userRoles.userId })
      .from(userRoles)
      .where(eq(userRoles.roleId, roleId));

    const affectedUserIds = affectedUsers.map((user) => user.userId);
    if (affectedUserIds.length > 0) {
      await tx
        .update(users)
        .set(advanceAuthorizationVersion())
        .where(inArray(users.id, affectedUserIds));
    }
  });
}

export async function deleteRoleRaw(roleId: number, executor?: IdentityExecutor): Promise<void> {
  const db = await resolveIdentityExecutor(executor);
  await db.delete(roles).where(eq(roles.id, roleId));
}

export async function getRoleUserCountRaw(
  roleId: number,
  executor?: IdentityExecutor,
): Promise<number> {
  const db = await resolveIdentityExecutor(executor);
  const rows = await db
    .select({ userCount: count() })
    .from(userRoles)
    .where(eq(userRoles.roleId, roleId));

  return rows.at(0)?.userCount ?? 0;
}
