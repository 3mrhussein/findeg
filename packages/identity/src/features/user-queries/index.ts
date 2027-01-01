import { eq, inArray } from 'drizzle-orm';
import {
  passwordCredentials,
  permissions,
  rolePermissions,
  roles,
  userPermissions,
  userRoles,
  users,
} from '@findeg/db/schema/identity';
import type { ID } from '@findeg/db/types';
import {
  advanceAuthorizationVersion,
  resolveIdentityExecutor,
  withIdentityTransaction,
  type IdentityExecutor,
  type IdentityReadExecutor,
} from '../database';

export type UserRow = typeof users.$inferSelect;

export interface PasswordCredentialsRow {
  userId: number;
  passwordHash: string;
  hashStrategy: 'bcrypt' | 'argon2';
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthorizationContext {
  activeRoleIds: string[];
  permissionCodes: string[];
  organizationId?: string;
}

export interface CreateUserInput {
  email: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  image?: string;
  portalRole?: UserRow['portalRole'];
}

export interface UpdateUserInput {
  firstName?: string;
  lastName?: string;
  phone?: string;
  image?: string;
  emailVerified?: Date;
  verifiedPhone?: boolean;
  isActive?: boolean;
  portalRole?: UserRow['portalRole'];
}

/** Reads a single user by ID using the caller's executor. */
export async function getUserById(
  executor: IdentityReadExecutor,
  userId: number,
): Promise<UserRow | null> {
  const rows = await executor.select().from(users).where(eq(users.id, userId)).limit(1);
  return rows.at(0) ?? null;
}

/** Batch-loads users by ID without cross-schema JOINs. */
export async function getUsersByIds(
  executor: IdentityReadExecutor,
  userIds: readonly number[],
): Promise<UserRow[]> {
  if (userIds.length === 0) return [];
  return executor
    .select()
    .from(users)
    .where(inArray(users.id, [...userIds]));
}

export async function getById(userId: ID, executor?: IdentityExecutor): Promise<UserRow | null> {
  const db = await resolveIdentityExecutor(executor);
  return getUserById(db, userId);
}

export async function getByEmail(
  email: string,
  executor?: IdentityExecutor,
): Promise<UserRow | null> {
  const db = await resolveIdentityExecutor(executor);
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return rows.at(0) ?? null;
}

export async function getByEmailWithPassword(
  email: string,
  executor?: IdentityExecutor,
): Promise<(UserRow & { password: string | null }) | null> {
  const db = await resolveIdentityExecutor(executor);
  const rows = await db
    .select({
      user: users,
      passwordHash: passwordCredentials.passwordHash,
    })
    .from(users)
    .leftJoin(passwordCredentials, eq(users.id, passwordCredentials.userId))
    .where(eq(users.email, email))
    .limit(1);

  const first = rows.at(0);
  if (!first) return null;

  return {
    ...first.user,
    password: first.passwordHash ?? null,
  };
}

export async function findPasswordCredentials(
  userId: ID,
  executor?: IdentityExecutor,
): Promise<PasswordCredentialsRow | null> {
  const db = await resolveIdentityExecutor(executor);
  const rows = await db
    .select()
    .from(passwordCredentials)
    .where(eq(passwordCredentials.userId, userId))
    .limit(1);

  const pc = rows.at(0);
  if (!pc) return null;

  return {
    userId: pc.userId,
    passwordHash: pc.passwordHash,
    hashStrategy: pc.hashStrategy as 'bcrypt' | 'argon2',
    createdAt: pc.createdAt,
    updatedAt: pc.updatedAt,
  };
}

export async function getAuthorizationContext(
  userId: ID,
  executor?: IdentityExecutor,
): Promise<AuthorizationContext> {
  try {
    const db = await resolveIdentityExecutor(executor);
    const [roleRows, permissionRows, overrideRows] = await Promise.all([
      db
        .select({
          roleCode: roles.code,
          scope: userRoles.scope,
          organizationId: userRoles.organizationId,
        })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(eq(userRoles.userId, userId)),
      db
        .select({
          permissionCode: permissions.code,
        })
        .from(userRoles)
        .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
        .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
        .where(eq(userRoles.userId, userId)),
      db
        .select({
          permissionCode: permissions.code,
          action: userPermissions.action,
        })
        .from(userPermissions)
        .innerJoin(permissions, eq(permissions.id, userPermissions.permissionId))
        .where(eq(userPermissions.userId, userId)),
    ]);

    const activeRoleIds = Array.from(
      new Set(roleRows.map((row) => row.roleCode.trim()).filter(Boolean)),
    );

    const effectivePermissions = new Set(
      permissionRows.map((row) => row.permissionCode.trim()).filter(Boolean),
    );

    for (const override of overrideRows) {
      if (!override.permissionCode) continue;
      if (override.action === 'grant') {
        effectivePermissions.add(override.permissionCode);
      } else {
        effectivePermissions.delete(override.permissionCode);
      }
    }

    const scopedRole = roleRows.find(
      (row) => row.scope === 'organization' && row.organizationId !== null,
    );

    return {
      activeRoleIds,
      permissionCodes: Array.from(effectivePermissions),
      organizationId: scopedRole?.organizationId ? String(scopedRole.organizationId) : undefined,
    };
  } catch {
    return {
      activeRoleIds: [],
      permissionCodes: [],
    };
  }
}

export async function create(
  input: CreateUserInput,
  executor?: IdentityExecutor,
): Promise<UserRow> {
  const db = await resolveIdentityExecutor(executor);
  const rows = await db
    .insert(users)
    .values({
      email: input.email,
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      image: input.image,
      portalRole: input.portalRole ?? 'customer',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .returning();

  const created = rows.at(0);
  if (!created) {
    throw new Error('Failed to create user');
  }
  return created;
}

export async function update(
  userId: ID,
  input: UpdateUserInput,
  executor?: IdentityExecutor,
): Promise<UserRow> {
  const db = await resolveIdentityExecutor(executor);
  const changesAuthorization = input.isActive !== undefined || input.portalRole !== undefined;

  const rows = await db
    .update(users)
    .set(
      changesAuthorization
        ? advanceAuthorizationVersion(input)
        : { ...input, updatedAt: new Date() },
    )
    .where(eq(users.id, userId))
    .returning();

  const updated = rows.at(0);
  if (!updated) {
    throw new Error(`User ${String(userId)} not found for update`);
  }
  return updated;
}

export async function upsertPasswordCredentials(
  userId: ID,
  payload: {
    passwordHash: string;
    hashStrategy: 'bcrypt' | 'argon2';
  },
  options: { isInitialCredential?: boolean } = {},
  executor?: IdentityExecutor,
): Promise<void> {
  await withIdentityTransaction(executor, async (tx) => {
    await tx
      .insert(passwordCredentials)
      .values({
        userId,
        passwordHash: payload.passwordHash,
        hashStrategy: payload.hashStrategy,
      })
      .onConflictDoUpdate({
        target: passwordCredentials.userId,
        set: {
          passwordHash: payload.passwordHash,
          hashStrategy: payload.hashStrategy,
          updatedAt: new Date(),
        },
      });

    if (!options.isInitialCredential) {
      await tx.update(users).set(advanceAuthorizationVersion()).where(eq(users.id, userId));
    }
  });
}

export const userQueries = {
  getById,
  getByEmail,
  getByEmailWithPassword,
  findPasswordCredentials,
  getAuthorizationContext,
  create,
  update,
  upsertPasswordCredentials,
};
