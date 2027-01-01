import { eq, inArray } from 'drizzle-orm';
import {
  passwordCredentials,
  permissions,
  roles,
  userPermissions,
  userRoles,
  users,
} from '@findeg/db/schema/identity';
import {
  advanceAuthorizationVersion,
  resolveIdentityExecutor,
  withIdentityTransaction,
  type IdentityExecutor,
} from '../database';

export interface AdminUserRowRaw {
  id: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  isActive: boolean;
  createdAt: Date;
}

export interface AdminUserRoleRowRaw {
  userId: number;
  roleId: number;
  roleCode: string;
  roleName: string;
}

export interface AdminUserPermissionOverrideRowRaw {
  userId: number;
  permissionCode: string;
  action: string;
}

export interface AdminUsersSnapshotRaw {
  users: AdminUserRowRaw[];
  roles: AdminUserRoleRowRaw[];
  permissionOverrides: AdminUserPermissionOverrideRowRaw[];
}

export interface CreateAdminUserRawInput {
  email: string;
  firstName: string;
  lastName: string;
  passwordHash: string;
  roleIds: number[];
}

export interface UpdateAdminUserRawInput {
  firstName?: string;
  lastName?: string;
  isActive?: boolean;
  roleIds?: number[];
}

export interface PermissionOverrideMutationRawInput {
  permissionId: number;
  action: 'grant' | 'revoke';
}

export async function listAdminUserIdsRaw(executor?: IdentityExecutor): Promise<number[]> {
  const db = await resolveIdentityExecutor(executor);
  const rows = await db.selectDistinct({ userId: userRoles.userId }).from(userRoles);
  return rows.map((row) => row.userId);
}

export async function getAdminUsersSnapshotRaw(
  userIds: number[],
  executor?: IdentityExecutor,
): Promise<AdminUsersSnapshotRaw> {
  if (userIds.length === 0) {
    return {
      users: [],
      roles: [],
      permissionOverrides: [],
    };
  }

  const db = await resolveIdentityExecutor(executor);
  const [userRows, roleRows, overrideRows] = await Promise.all([
    db
      .select({
        id: users.id,
        email: users.email,
        firstName: users.firstName,
        lastName: users.lastName,
        isActive: users.isActive,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(inArray(users.id, userIds)),
    db
      .select({
        userId: userRoles.userId,
        roleId: roles.id,
        roleCode: roles.code,
        roleName: roles.name,
      })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(inArray(userRoles.userId, userIds)),
    db
      .select({
        userId: userPermissions.userId,
        permissionCode: permissions.code,
        action: userPermissions.action,
      })
      .from(userPermissions)
      .innerJoin(permissions, eq(permissions.id, userPermissions.permissionId))
      .where(inArray(userPermissions.userId, userIds)),
  ]);

  return {
    users: userRows,
    roles: roleRows,
    permissionOverrides: overrideRows,
  };
}

export async function createAdminUserRaw(
  input: CreateAdminUserRawInput,
  executor?: IdentityExecutor,
): Promise<number> {
  return withIdentityTransaction(executor, async (tx) => {
    const inserted = await tx
      .insert(users)
      .values({
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        portalRole: 'staff',
        isActive: true,
      })
      .returning({ id: users.id });

    const newUser = inserted.at(0);
    if (!newUser) {
      throw new Error('Failed to insert admin user');
    }

    await tx.insert(passwordCredentials).values({
      userId: newUser.id,
      passwordHash: input.passwordHash,
      hashStrategy: 'bcrypt',
    });

    if (input.roleIds.length > 0) {
      await tx.insert(userRoles).values(
        input.roleIds.map((roleId) => ({
          userId: newUser.id,
          roleId,
          scope: 'global' as const,
        })),
      );
    }

    return newUser.id;
  });
}

export async function updateAdminUserRaw(
  userId: number,
  input: UpdateAdminUserRawInput,
  executor?: IdentityExecutor,
): Promise<void> {
  await withIdentityTransaction(executor, async (tx) => {
    const changesAuthorization = input.isActive !== undefined || input.roleIds !== undefined;

    if (
      input.firstName !== undefined ||
      input.lastName !== undefined ||
      input.isActive !== undefined ||
      input.roleIds !== undefined
    ) {
      const updates: Partial<typeof users.$inferInsert> = {};
      if (input.firstName !== undefined) updates.firstName = input.firstName;
      if (input.lastName !== undefined) updates.lastName = input.lastName;
      if (input.isActive !== undefined) updates.isActive = input.isActive;

      await tx
        .update(users)
        .set(
          changesAuthorization
            ? advanceAuthorizationVersion(updates)
            : { ...updates, updatedAt: new Date() },
        )
        .where(eq(users.id, userId));
    }

    if (input.roleIds !== undefined) {
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));

      if (input.roleIds.length > 0) {
        await tx.insert(userRoles).values(
          input.roleIds.map((roleId) => ({
            userId,
            roleId,
            scope: 'global' as const,
          })),
        );
      }
    }
  });
}

export async function deactivateAdminUserRaw(
  userId: number,
  executor?: IdentityExecutor,
): Promise<void> {
  const db = await resolveIdentityExecutor(executor);
  await db
    .update(users)
    .set(advanceAuthorizationVersion({ isActive: false }))
    .where(eq(users.id, userId));
}

export async function setAdminPermissionOverridesRaw(
  userId: number,
  overrides: PermissionOverrideMutationRawInput[],
  grantedBy: number,
  executor?: IdentityExecutor,
): Promise<void> {
  await withIdentityTransaction(executor, async (tx) => {
    await tx.delete(userPermissions).where(eq(userPermissions.userId, userId));

    if (overrides.length > 0) {
      await tx.insert(userPermissions).values(
        overrides.map((override) => ({
          userId,
          permissionId: override.permissionId,
          action: override.action,
          grantedBy,
        })),
      );
    }

    await tx.update(users).set(advanceAuthorizationVersion()).where(eq(users.id, userId));
  });
}
