import { randomBytes } from 'node:crypto';
import {
  authAccounts,
  guestPrincipals,
  organizationMemberships,
  organizations,
  passwordCredentials,
  permissions,
  rolePermissions,
  roles,
  userPermissions,
  userRoles,
  users,
} from '../src/schema/identity';
import { paymentMethods } from '../src/schema/payments';
import { eq } from 'drizzle-orm';
import type { Db } from '../src/connection';
import { prepareSeedData, hashPassword, ensureParents } from './helpers';

import { z } from 'zod';

import permissionsData from './data/permissions.json';
import rolesData from './data/roles.json';
import organizationsData from './data/organizations.json';
import usersData from './data/users.json';
import rolePermissionsData from './data/role_permissions.json';
import userRolesData from './data/user_roles.json';
import organizationMembershipsData from './data/organization_memberships.json';
import authAccountsData from './data/auth_accounts.json';
import guestPrincipalsData from './data/guest_principals.json';
import paymentMethodsData from './data/payment_methods.json';
import userPermissionsData from './data/user_permissions.json';
import {
  AuthProviderSchema,
  OrganizationIdSchema,
  PaymentProviderSchema,
  PermissionCodeSchema,
  RoleIdSchema,
} from '../src/types';

interface SeedUser {
  id: number;
  email: string;
  portalRole?: string;
  password?: string;
  [key: string]: unknown;
}

export interface SeedIdentityOptions {
  readonly appEnv?: string;
  readonly stagingSeedStaffPassword?: string;
}

function assertNonEmptyStagingStaffPassword(
  appEnv: string,
  stagingSeedStaffPassword: string | undefined,
): string {
  if (!stagingSeedStaffPassword || stagingSeedStaffPassword.trim() === '') {
    throw new Error(
      `STAGING_SEED_STAFF_PASSWORD is required when APP_ENV is ${appEnv} (no default fallback).`,
    );
  }
  return stagingSeedStaffPassword;
}

function assertAllowedSeedAppEnv(appEnv: string | undefined): 'local' | 'staging' | 'production' {
  if (appEnv !== 'local' && appEnv !== 'staging' && appEnv !== 'production') {
    throw new Error(
      `Refusing to seed identity passwords: APP_ENV must be "local", "staging", or "production" (got "${appEnv ?? ''}").`,
    );
  }
  return appEnv;
}

/**
 * Resolves the password assigned to a seeded user account.
 * Dev defaults (`user.password || 'password123'`) are permitted ONLY when `appEnv === 'local'`.
 * On `staging` and `production`, staff accounts require `STAGING_SEED_STAFF_PASSWORD` with no
 * fallback, while customer accounts receive random non-guessable passwords so the staff secret
 * is never shared with customers.
 */
export function resolveSeedPassword(
  user: SeedUser,
  appEnv: string | undefined = process.env.APP_ENV,
  stagingSeedStaffPassword: string | undefined = process.env.STAGING_SEED_STAFF_PASSWORD,
): string {
  const resolvedEnv = assertAllowedSeedAppEnv(appEnv);
  if (resolvedEnv === 'local') {
    return user.password || 'password123';
  }
  if (user.portalRole === 'staff') {
    return assertNonEmptyStagingStaffPassword(resolvedEnv, stagingSeedStaffPassword);
  }
  return randomBytes(24).toString('base64url');
}

export async function seedIdentity(db: Db, options: SeedIdentityOptions = {}) {
  const resolvedEnv = assertAllowedSeedAppEnv(options.appEnv ?? process.env.APP_ENV);
  const stagingSeedStaffPassword =
    options.stagingSeedStaffPassword ?? process.env.STAGING_SEED_STAFF_PASSWORD;
  if (resolvedEnv !== 'local') {
    assertNonEmptyStagingStaffPassword(resolvedEnv, stagingSeedStaffPassword);
  }
  console.log('🌱 Seeding Identity Domain...');

  // 1. Permissions (Independent)
  if (permissionsData.length > 0) {
    console.log('  - Seeding Permissions...');
    await db
      .insert(permissions)
      .values(
        prepareSeedData(
          permissions,
          permissionsData,
          z.object({ code: PermissionCodeSchema }).passthrough(),
        ),
      );
  }

  // 2. Roles (Independent)
  if (rolesData.length > 0) {
    console.log('  - Seeding Roles...');
    await db
      .insert(roles)
      .values(prepareSeedData(roles, rolesData, z.object({ code: RoleIdSchema }).passthrough()));
  }

  // 3. Organizations (Independent)
  if (organizationsData.length > 0) {
    console.log('  - Seeding Organizations...');
    await db
      .insert(organizations)
      .values(
        prepareSeedData(
          organizations,
          organizationsData,
          z.object({ code: OrganizationIdSchema }).passthrough(),
        ),
      );
  }

  // 4. Guest Principals (Independent)
  if (guestPrincipalsData.length > 0) {
    console.log('  - Seeding Guest Principals...');
    await db.insert(guestPrincipals).values(prepareSeedData(guestPrincipals, guestPrincipalsData));
  }

  // 5. Users & Credentials
  if (usersData.length > 0) {
    console.log('  - Seeding Users & Credentials...');
    for (const user of usersData as SeedUser[]) {
      const [insertedUser] = await db
        .insert(users)
        .values(prepareSeedData(users, [user])[0])
        .returning();

      const password = resolveSeedPassword(user, resolvedEnv, stagingSeedStaffPassword);
      const passwordHash = await hashPassword(password);

      await db.insert(passwordCredentials).values({
        userId: insertedUser.id,
        passwordHash,
        hashStrategy: 'bcrypt',
      });
    }
  }

  // 6. Role-Permissions (Depends on Roles, Permissions)
  if (rolePermissionsData.length > 0) {
    console.log('  - Seeding Role-Permissions...');
    await ensureParents(db, [
      { table: roles, name: '"identity"."roles"' },
      { table: permissions, name: '"identity"."permissions"' },
    ]);
    const rpInsert = await Promise.all(
      rolePermissionsData.map(async (rp) => {
        const [foundRole] = await db.select().from(roles).where(eq(roles.id, rp.roleId)).limit(1);
        const [foundPermission] = await db
          .select()
          .from(permissions)
          .where(eq(permissions.id, rp.permissionId))
          .limit(1);

        if (!foundRole || !foundPermission) {
          throw new Error(
            `❌ Logical Validation Error: Invalid Role/Permission mapping: ${rp.roleId} -> ${rp.permissionId}`,
          );
        }

        return {
          roleId: foundRole.id,
          permissionId: foundPermission.id,
          createdAt: rp.createdAt ? new Date(rp.createdAt) : new Date(),
        };
      }),
    );
    await db.insert(rolePermissions).values(rpInsert);
  }

  // 7. Dependent on Users
  if (usersData.length > 0) {
    // Auth Accounts
    if (authAccountsData.length > 0) {
      console.log('  - Seeding Auth Accounts...');
      await db
        .insert(authAccounts)
        .values(
          prepareSeedData(
            authAccounts,
            authAccountsData,
            z.object({ provider: AuthProviderSchema }).passthrough(),
          ),
        );
    }

    // User-Roles
    if (userRolesData.length > 0) {
      console.log('  - Seeding User-Roles...');
      await ensureParents(db, [
        { table: users, name: '"identity"."users"' },
        { table: roles, name: '"identity"."roles"' },
      ]);
      const urInsert = await Promise.all(
        userRolesData.map(async (ur) => {
          const [foundUser] = await db.select().from(users).where(eq(users.id, ur.userId)).limit(1);
          const [foundRole] = await db.select().from(roles).where(eq(roles.id, ur.roleId)).limit(1);

          if (!foundUser || !foundRole) {
            throw new Error(
              `❌ Logical Validation Error: User Role assignment failed for User ${ur.userId} or Role ${ur.roleId}`,
            );
          }

          return {
            userId: foundUser.id,
            roleId: foundRole.id,
            scope: ur.scope as typeof userRoles.$inferInsert.scope,
            organizationId: ur.organizationId,
            createdAt: ur.createdAt ? new Date(ur.createdAt) : new Date(),
          };
        }),
      );
      await db.insert(userRoles).values(urInsert);
    }

    // User Permissions (Direct Overrides)
    if (userPermissionsData.length > 0) {
      console.log('  - Seeding User-Permissions...');
      await ensureParents(db, [
        { table: users, name: '"identity"."users"' },
        { table: permissions, name: '"identity"."permissions"' },
      ]);
      await db
        .insert(userPermissions)
        .values(prepareSeedData(userPermissions, userPermissionsData));
    }

    // Organization Memberships
    if (organizationMembershipsData.length > 0) {
      console.log('  - Seeding Organization Memberships...');
      await ensureParents(db, [
        { table: organizations, name: '"identity"."organizations"' },
        { table: users, name: '"identity"."users"' },
      ]);
      const omInsert = await Promise.all(
        organizationMembershipsData.map(async (om) => {
          const [foundOrg] = await db
            .select()
            .from(organizations)
            .where(eq(organizations.id, om.organizationId))
            .limit(1);
          const [foundUser] = await db.select().from(users).where(eq(users.id, om.userId)).limit(1);

          if (!foundOrg || !foundUser) {
            throw new Error(
              `❌ Logical Validation Error: Org Membership failed for User ${om.userId} or Org ${om.organizationId}`,
            );
          }

          return {
            organizationId: foundOrg.id,
            userId: foundUser.id,
            status: om.status || 'active',
            createdAt: om.createdAt ? new Date(om.createdAt) : new Date(),
          };
        }),
      );
      await db.insert(organizationMemberships).values(omInsert);
    }

    // Payment Methods
    if (paymentMethodsData.length > 0) {
      console.log('  - Seeding Payment Methods...');
      await db
        .insert(paymentMethods)
        .values(
          prepareSeedData(
            paymentMethods,
            paymentMethodsData,
            z.object({ provider: PaymentProviderSchema }).passthrough(),
          ),
        );
    }
  }
}
