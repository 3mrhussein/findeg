import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  permissions,
  rolePermissions,
  roles,
  sessions,
  userPermissions,
  userRoles,
  users,
} from '@findeg/db/schema/identity';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';
import { PERMISSION_CODES } from '../../contracts';
import {
  STAFF_SESSION_TTL_MS,
  createSession,
  hashSessionToken,
  resolveSession,
  revokeAllPrincipalSessions,
  revokeSession,
} from '../index';

describe('identity.sessions opaque sessions on real PostgreSQL', () => {
  let testDb: TestDatabase;

  beforeAll(() => {
    testDb = connectToTestDatabase();
  });

  afterAll(async () => {
    await testDb.close();
  });

  async function seedStaffWithRoleAndPermission() {
    const suffix = randomUUID().slice(0, 8);
    const userRows = await testDb.db
      .insert(users)
      .values({
        email: `staff-${suffix}@example.com`,
        firstName: 'Staff',
        lastName: 'Member',
        portalRole: 'staff',
        isActive: true,
      })
      .returning();
    const user = userRows.at(0);
    if (!user) throw new Error('Expected seeded staff user');

    const roleRows = await testDb.db
      .insert(roles)
      .values({
        code: `ops_${suffix}` as never,
        name: 'Operations',
      })
      .returning();
    const role = roleRows.at(0);
    if (!role) throw new Error('Expected seeded role');

    const permReadRows = await testDb.db
      .insert(permissions)
      .values({
        code: `test.orders.read.${suffix}` as never,
        name: 'Read Orders',
      })
      .returning();
    const permRead = permReadRows.at(0);
    if (!permRead) throw new Error('Expected seeded read permission');

    const permWriteRows = await testDb.db
      .insert(permissions)
      .values({
        code: `test.orders.write.${suffix}` as never,
        name: 'Write Orders',
      })
      .returning();
    const permWrite = permWriteRows.at(0);
    if (!permWrite) throw new Error('Expected seeded write permission');

    await testDb.db.insert(rolePermissions).values([
      { roleId: role.id, permissionId: permRead.id },
      { roleId: role.id, permissionId: permWrite.id },
    ]);
    await testDb.db.insert(userRoles).values({
      userId: user.id,
      roleId: role.id,
      scope: 'global',
    });

    return { user, role, permRead, permWrite };
  }

  it('stores only SHA-256 hash in identity.sessions and resolves live staff authorization', async () => {
    const { user, role, permRead, permWrite } = await seedStaffWithRoleAndPermission();
    const now = new Date('2027-01-01T10:00:00.000Z');

    const created = await createSession({ principalId: user.id, now }, testDb.db);
    expect(created.expiresAt.getTime()).toBe(now.getTime() + STAFF_SESSION_TTL_MS);

    const rawLookup = await testDb.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, created.token));
    expect(rawLookup).toEqual([]);

    const hashedLookup = await testDb.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, hashSessionToken(created.token)));
    expect(hashedLookup).toHaveLength(1);
    expect(hashedLookup.at(0)?.tokenHash).not.toBe(created.token);
    expect(hashedLookup.at(0)?.realm).toBe('staff');
    expect(hashedLookup.at(0)?.revokedAt).toBeNull();

    const resolved = await resolveSession(
      created.token,
      { realm: 'staff', now: new Date('2027-01-01T12:00:00.000Z') },
      testDb.db,
    );
    expect(resolved).not.toBeNull();
    expect(resolved?.userId).toBe(user.id);
    expect(resolved?.portalRole).toBe('staff');
    expect(resolved?.activeRoleIds).toEqual([role.code]);
    expect(resolved?.permissionCodes).toContain(PERMISSION_CODES.ADMIN_PORTAL);
    expect(resolved?.permissionCodes).toContain(permRead.code);
    expect(resolved?.permissionCodes).toContain(permWrite.code);
  });

  it('enforces absolute 24-hour TTL without sliding renewal and refuses expired sessions', async () => {
    const { user } = await seedStaffWithRoleAndPermission();
    const issuedAt = new Date('2027-01-01T10:00:00.000Z');
    const created = await createSession({ principalId: user.id, now: issuedAt }, testDb.db);

    const justBeforeExpiry = new Date(issuedAt.getTime() + STAFF_SESSION_TTL_MS - 1_000);
    const active = await resolveSession(
      created.token,
      { realm: 'staff', now: justBeforeExpiry },
      testDb.db,
    );
    expect(active?.userId).toBe(user.id);

    // expires_at must remain unchanged (no sliding renewal)
    const rowAfterResolve = await testDb.db
      .select({ expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(eq(sessions.id, created.sessionId));
    expect(rowAfterResolve.at(0)?.expiresAt.getTime()).toBe(created.expiresAt.getTime());

    // At and after exact expiry, session is refused
    const atExpiry = new Date(issuedAt.getTime() + STAFF_SESSION_TTL_MS);
    await expect(
      resolveSession(created.token, { realm: 'staff', now: atExpiry }, testDb.db),
    ).resolves.toBeNull();
  });

  it('refuses revoked and logged-out sessions and supports revokeAllPrincipalSessions', async () => {
    const { user: userA } = await seedStaffWithRoleAndPermission();
    const { user: userB } = await seedStaffWithRoleAndPermission();
    const now = new Date();

    const s1 = await createSession({ principalId: userA.id, now }, testDb.db);
    const s2 = await createSession({ principalId: userA.id, now }, testDb.db);
    const s3 = await createSession({ principalId: userA.id, now }, testDb.db);
    const otherUserSession = await createSession({ principalId: userB.id, now }, testDb.db);

    await expect(revokeSession(s1.token, testDb.db)).resolves.toBe(true);
    await expect(revokeSession(s1.token, testDb.db)).resolves.toBe(false);
    await expect(resolveSession(s1.token, { realm: 'staff', now }, testDb.db)).resolves.toBeNull();

    await expect(revokeSession(s2.sessionId, testDb.db)).resolves.toBe(true);
    await expect(resolveSession(s2.token, { realm: 'staff', now }, testDb.db)).resolves.toBeNull();

    // s3 still active before revokeAll
    await expect(
      resolveSession(s3.token, { realm: 'staff', now }, testDb.db),
    ).resolves.not.toBeNull();
    await expect(revokeAllPrincipalSessions(userA.id, 'staff', testDb.db)).resolves.toBe(1);
    await expect(resolveSession(s3.token, { realm: 'staff', now }, testDb.db)).resolves.toBeNull();

    // Another user's session remains active
    await expect(
      resolveSession(otherUserSession.token, { realm: 'staff', now }, testDb.db),
    ).resolves.not.toBeNull();
  });

  it('refuses wrong-realm sessions and enforces realm check constraint and unique token_hash', async () => {
    const { user } = await seedStaffWithRoleAndPermission();
    const rawCustomerToken = `cust-raw-${randomUUID()}`;
    const now = new Date();

    await testDb.db.insert(sessions).values({
      tokenHash: hashSessionToken(rawCustomerToken),
      realm: 'customer',
      principalId: user.id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + STAFF_SESSION_TTL_MS),
    });

    await expect(
      resolveSession(rawCustomerToken, { realm: 'staff', now }, testDb.db),
    ).resolves.toBeNull();

    // Unique token_hash constraint
    await expect(
      testDb.db.insert(sessions).values({
        tokenHash: hashSessionToken(rawCustomerToken),
        realm: 'staff',
        principalId: user.id,
        createdAt: now,
        expiresAt: new Date(now.getTime() + STAFF_SESSION_TTL_MS),
      }),
    ).rejects.toThrow();

    // Invalid realm check constraint
    await expect(
      testDb.db.insert(sessions).values({
        tokenHash: hashSessionToken(`bad-${randomUUID()}`),
        realm: 'partner' as 'staff',
        principalId: user.id,
        createdAt: now,
        expiresAt: new Date(now.getTime() + STAFF_SESSION_TTL_MS),
      }),
    ).rejects.toThrow();
  });

  it('reflects disabled staff account and removed role/permission on the very next resolveSession call', async () => {
    const { user, role, permRead, permWrite } = await seedStaffWithRoleAndPermission();
    const now = new Date();
    const created = await createSession({ principalId: user.id, now }, testDb.db);

    const initial = await resolveSession(created.token, { realm: 'staff', now }, testDb.db);
    expect(initial?.permissionCodes).toContain(permWrite.code);
    expect(initial?.activeRoleIds).toContain(role.code);

    // Revoke a single permission override -> takes effect immediately
    await testDb.db.insert(userPermissions).values({
      userId: user.id,
      permissionId: permWrite.id,
      action: 'revoke',
    });
    const afterOverrideRevoke = await resolveSession(
      created.token,
      { realm: 'staff', now },
      testDb.db,
    );
    expect(afterOverrideRevoke?.permissionCodes).not.toContain(permWrite.code);
    expect(afterOverrideRevoke?.permissionCodes).toContain(permRead.code);

    // Remove the role -> role & role permissions disappear immediately
    await testDb.db
      .delete(userRoles)
      .where(and(eq(userRoles.userId, user.id), eq(userRoles.roleId, role.id)));
    const afterRoleRemoval = await resolveSession(
      created.token,
      { realm: 'staff', now },
      testDb.db,
    );
    expect(afterRoleRemoval?.activeRoleIds).toEqual([]);
    expect(afterRoleRemoval?.permissionCodes).not.toContain(permRead.code);

    // Disable staff account -> refused immediately
    await testDb.db.update(users).set({ isActive: false }).where(eq(users.id, user.id));
    await expect(
      resolveSession(created.token, { realm: 'staff', now }, testDb.db),
    ).resolves.toBeNull();
  });

  it('refuses staff session immediately when portalRole is demoted from staff to customer', async () => {
    const { user } = await seedStaffWithRoleAndPermission();
    const now = new Date();
    const created = await createSession({ principalId: user.id, now }, testDb.db);

    await expect(
      resolveSession(created.token, { realm: 'staff', now }, testDb.db),
    ).resolves.not.toBeNull();

    await testDb.db.update(users).set({ portalRole: 'customer' }).where(eq(users.id, user.id));
    await expect(
      resolveSession(created.token, { realm: 'staff', now }, testDb.db),
    ).resolves.toBeNull();
  });
});
