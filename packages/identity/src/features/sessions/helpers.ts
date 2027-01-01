import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import {
  permissions,
  rolePermissions,
  roles,
  sessions,
  userPermissions,
  userRoles,
} from '@findeg/db/schema/identity';
import { assertInvariant } from '@findeg/domain-errors';
import type { SessionPayload } from '../contracts';
import { buildCurrentSessionPayload, type CurrentAuthorizationContext } from '../current-session';
import {
  resolveIdentityExecutor,
  type IdentityExecutor,
  type IdentityReadExecutor,
} from '../database';
import { getUserById } from '../user-queries';
import { SESSION_TOKEN_BYTES, STAFF_SESSION_TTL_MS } from './constants';
import type {
  CreateSessionInput,
  CreatedSession,
  ResolveSessionOptions,
  SessionRealm,
} from './types';

/** Generates 32 crypto-random bytes encoded as base64url for cookie transport. */
export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
}

/** Computes the SHA-256 hex digest persisted in `identity.sessions.token_hash`. */
export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

async function loadLiveAuthorizationContext(
  executor: IdentityReadExecutor,
  userId: number,
): Promise<CurrentAuthorizationContext> {
  const [roleRows, permissionRows, overrideRows] = await Promise.all([
    executor
      .select({
        roleCode: roles.code,
        scope: userRoles.scope,
        organizationId: userRoles.organizationId,
      })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, userId)),
    executor
      .select({
        permissionCode: permissions.code,
      })
      .from(userRoles)
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
      .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
      .where(eq(userRoles.userId, userId)),
    executor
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
    organizationId:
      scopedRole?.organizationId !== null && scopedRole?.organizationId !== undefined
        ? String(scopedRole.organizationId)
        : undefined,
  };
}

/**
 * Creates a server-side opaque staff session with an absolute 24-hour lifetime.
 * Only the SHA-256 hex digest is persisted; the raw token is returned once to the caller.
 */
export async function createSession(
  input: CreateSessionInput,
  executor?: IdentityExecutor,
): Promise<CreatedSession> {
  assertInvariant(
    Number.isInteger(input.principalId) && input.principalId > 0,
    'Session principalId must be a positive integer',
  );

  const realm = input.realm ?? 'staff';
  const createdAt = input.now ?? new Date();
  const expiresAt = new Date(createdAt.getTime() + STAFF_SESSION_TTL_MS);
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const db = await resolveIdentityExecutor(executor);

  const rows = await db
    .insert(sessions)
    .values({
      tokenHash,
      realm,
      principalId: input.principalId,
      createdAt,
      expiresAt,
    })
    .returning({
      id: sessions.id,
      principalId: sessions.principalId,
      realm: sessions.realm,
      expiresAt: sessions.expiresAt,
    });

  const created = rows.at(0);
  assertInvariant(created !== undefined, 'Failed to persist session');

  return {
    token,
    sessionId: created.id,
    principalId: created.principalId,
    realm: 'staff',
    expiresAt: created.expiresAt,
  };
}

/**
 * Resolves a raw opaque token by SHA-256 hash, realm, non-revoked status, and absolute expiry,
 * then re-reads the live user row, active roles, role permissions, and overrides.
 * Never extends `expires_at` (no sliding renewal).
 */
export async function resolveSession(
  rawToken: string,
  options?: ResolveSessionOptions,
  executor?: IdentityExecutor,
): Promise<SessionPayload | null> {
  if (!rawToken || rawToken.trim().length === 0) {
    return null;
  }

  const expectedRealm = options?.realm ?? 'staff';
  const now = options?.now ?? new Date();
  const tokenHash = hashSessionToken(rawToken);
  const db = await resolveIdentityExecutor(executor);

  const sessionRows = await db
    .select({
      id: sessions.id,
      principalId: sessions.principalId,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        eq(sessions.realm, expectedRealm),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
      ),
    )
    .limit(1);

  const sessionRow = sessionRows.at(0);
  if (!sessionRow) {
    return null;
  }

  const user = await getUserById(db, sessionRow.principalId);
  if (!user || !user.isActive) {
    return null;
  }

  if (expectedRealm === 'staff' && user.portalRole !== 'staff') {
    return null;
  }

  const authorization = await loadLiveAuthorizationContext(db, user.id);
  return buildCurrentSessionPayload(user, authorization);
}

/**
 * Revokes a single session by raw token string or numeric session ID.
 * Returns `true` if an active session row was revoked, `false` otherwise.
 */
export async function revokeSession(
  tokenOrId: string | number,
  executor?: IdentityExecutor,
): Promise<boolean> {
  if (typeof tokenOrId === 'number') {
    if (!Number.isInteger(tokenOrId) || tokenOrId <= 0) {
      return false;
    }
    const db = await resolveIdentityExecutor(executor);
    const rows = await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, tokenOrId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return rows.length > 0;
  }

  if (!tokenOrId || tokenOrId.trim().length === 0) {
    return false;
  }

  const db = await resolveIdentityExecutor(executor);
  const tokenHash = hashSessionToken(tokenOrId);
  const rows = await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  return rows.length > 0;
}

/**
 * Revokes all non-revoked sessions for a principal, optionally scoped to one realm.
 * Returns the number of session rows revoked.
 */
export async function revokeAllPrincipalSessions(
  principalId: number,
  realm?: SessionRealm,
  executor?: IdentityExecutor,
): Promise<number> {
  if (!Number.isInteger(principalId) || principalId <= 0) {
    return 0;
  }

  const db = await resolveIdentityExecutor(executor);
  const conditions = realm
    ? and(
        eq(sessions.principalId, principalId),
        eq(sessions.realm, realm),
        isNull(sessions.revokedAt),
      )
    : and(eq(sessions.principalId, principalId), isNull(sessions.revokedAt));

  const rows = await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(conditions)
    .returning({ id: sessions.id });
  return rows.length;
}
