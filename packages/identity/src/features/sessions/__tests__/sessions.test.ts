import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { PERMISSION_CODES } from '../../contracts';
import type { IdentityExecutor } from '../../database';
import {
  SESSION_TOKEN_BYTES,
  STAFF_SESSION_TTL_MS,
  createSession,
  generateSessionToken,
  hashSessionToken,
  resolveSession,
  revokeAllPrincipalSessions,
  revokeSession,
} from '../index';

function createFakeInsertExecutor(returningRows: unknown[]) {
  const values = vi.fn().mockReturnValue({
    returning: vi.fn().mockResolvedValue(returningRows),
  });
  const insert = vi.fn().mockReturnValue({ values });
  return { executor: { insert } as unknown as IdentityExecutor, insert, values };
}

function createFakeUpdateExecutor(returningRows: unknown[]) {
  const returning = vi.fn().mockResolvedValue(returningRows);
  const where = vi.fn().mockReturnValue({ returning });
  const set = vi.fn().mockReturnValue({ where });
  const update = vi.fn().mockReturnValue({ set });
  return { executor: { update } as unknown as IdentityExecutor, update, set, where, returning };
}

function createResolveExecutor(config: {
  sessionRows: unknown[];
  userRows?: unknown[];
  roleRows?: unknown[];
  permissionRows?: unknown[];
  overrideRows?: unknown[];
}) {
  const select = vi
    .fn()
    .mockReturnValueOnce({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve(config.sessionRows),
        }),
      }),
    })
    .mockReturnValueOnce({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve(config.userRows ?? []),
        }),
      }),
    })
    .mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => Promise.resolve(config.roleRows ?? []),
        }),
      }),
    })
    .mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          innerJoin: () => ({
            where: () => Promise.resolve(config.permissionRows ?? []),
          }),
        }),
      }),
    })
    .mockReturnValueOnce({
      from: () => ({
        innerJoin: () => ({
          where: () => Promise.resolve(config.overrideRows ?? []),
        }),
      }),
    });

  return { executor: { select } as unknown as IdentityExecutor, select };
}

describe('identity opaque sessions unit tests', () => {
  it('generates 32-byte base64url tokens with distinct values', () => {
    const first = generateSessionToken();
    const second = generateSessionToken();

    expect(first).not.toBe(second);
    expect(Buffer.from(first, 'base64url').byteLength).toBe(SESSION_TOKEN_BYTES);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hashes tokens deterministically with SHA-256 hex digest', () => {
    const raw = 'sample-raw-session-token';
    const expected = createHash('sha256').update(raw).digest('hex');

    expect(hashSessionToken(raw)).toBe(expected);
    expect(hashSessionToken(raw)).not.toBe(raw);
    expect(hashSessionToken(raw)).toHaveLength(64);
  });

  it('creates a staff session with absolute 24-hour expiry and persists only the token hash', async () => {
    const now = new Date('2027-01-01T12:00:00.000Z');
    const expectedExpiry = new Date(now.getTime() + STAFF_SESSION_TTL_MS);
    const { executor, values } = createFakeInsertExecutor([
      { id: 42, principalId: 7, realm: 'staff', expiresAt: expectedExpiry },
    ]);

    const created = await createSession({ principalId: 7, now }, executor);

    expect(created.sessionId).toBe(42);
    expect(created.principalId).toBe(7);
    expect(created.realm).toBe('staff');
    expect(created.expiresAt.toISOString()).toBe('2027-01-02T12:00:00.000Z');
    expect(Buffer.from(created.token, 'base64url').byteLength).toBe(SESSION_TOKEN_BYTES);

    const insertedRow = values.mock.calls[0]?.[0] as {
      tokenHash: string;
      realm: string;
      principalId: number;
      createdAt: Date;
      expiresAt: Date;
    };
    expect(insertedRow.tokenHash).toBe(hashSessionToken(created.token));
    expect(insertedRow.tokenHash).not.toBe(created.token);
    expect(insertedRow.realm).toBe('staff');
    expect(insertedRow.principalId).toBe(7);
    expect(insertedRow.createdAt).toEqual(now);
    expect(insertedRow.expiresAt).toEqual(expectedExpiry);
  });

  it('refuses non-positive principalId on session creation', async () => {
    const { executor } = createFakeInsertExecutor([]);
    await expect(createSession({ principalId: 0 }, executor)).rejects.toThrow(/positive integer/i);
  });

  it('returns null without querying DB when resolveSession receives empty or whitespace token', async () => {
    const select = vi.fn();
    const executor = { select } as unknown as IdentityExecutor;

    await expect(resolveSession('', undefined, executor)).resolves.toBeNull();
    await expect(resolveSession('   ', undefined, executor)).resolves.toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  it('returns null when session is missing, user is inactive, or user is not staff for staff realm', async () => {
    const missing = createResolveExecutor({ sessionRows: [] });
    await expect(resolveSession('tok', undefined, missing.executor)).resolves.toBeNull();

    const inactive = createResolveExecutor({
      sessionRows: [{ id: 1, principalId: 7 }],
      userRows: [{ id: 7, isActive: false, portalRole: 'staff' }],
    });
    await expect(resolveSession('tok', undefined, inactive.executor)).resolves.toBeNull();

    const customer = createResolveExecutor({
      sessionRows: [{ id: 1, principalId: 7 }],
      userRows: [{ id: 7, isActive: true, portalRole: 'customer' }],
    });
    await expect(resolveSession('tok', { realm: 'staff' }, customer.executor)).resolves.toBeNull();
  });

  it('builds live SessionPayload with roles, permissions, overrides, and organization scope', async () => {
    const active = createResolveExecutor({
      sessionRows: [{ id: 1, principalId: 7 }],
      userRows: [
        {
          id: 7,
          email: 'ops@findeg.com',
          firstName: 'Ops',
          lastName: 'User',
          isActive: true,
          portalRole: 'staff',
          authorizationVersion: 3,
        },
      ],
      roleRows: [{ roleCode: 'operations', scope: 'organization', organizationId: 9 }],
      permissionRows: [
        { permissionCode: 'admin.orders.read' },
        { permissionCode: 'admin.orders.write' },
      ],
      overrideRows: [
        { permissionCode: '', action: 'grant' },
        { permissionCode: 'admin.orders.write', action: 'revoke' },
        { permissionCode: 'admin.inventory.read', action: 'grant' },
      ],
    });

    const session = await resolveSession('tok', undefined, active.executor);
    expect(session).toMatchObject({
      userId: 7,
      portalRole: 'staff',
      subjectId: '7',
      actorType: 'user',
      activeRoleIds: ['operations'],
      organizationId: '9',
      tokenVersion: 3,
      user: {
        email: 'ops@findeg.com',
        firstName: 'Ops',
        lastName: 'User',
        fullName: 'Ops User',
      },
    });
    expect(session?.permissionCodes?.sort()).toEqual(
      [PERMISSION_CODES.ADMIN_PORTAL, 'admin.inventory.read', 'admin.orders.read'].sort(),
    );
  });

  it('handles revokeSession for invalid inputs without querying DB', async () => {
    const update = vi.fn();
    const executor = { update } as unknown as IdentityExecutor;

    await expect(revokeSession(0, executor)).resolves.toBe(false);
    await expect(revokeSession(-3, executor)).resolves.toBe(false);
    await expect(revokeSession(1.5, executor)).resolves.toBe(false);
    await expect(revokeSession('', executor)).resolves.toBe(false);
    await expect(revokeSession('   ', executor)).resolves.toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it('returns true/false from revokeSession and count from revokeAllPrincipalSessions', async () => {
    const byToken = createFakeUpdateExecutor([{ id: 10 }]);
    await expect(revokeSession('raw-token', byToken.executor)).resolves.toBe(true);
    expect(byToken.update).toHaveBeenCalledTimes(1);

    const byIdMissing = createFakeUpdateExecutor([]);
    await expect(revokeSession(99, byIdMissing.executor)).resolves.toBe(false);

    const revokeAll = createFakeUpdateExecutor([{ id: 1 }, { id: 2 }]);
    await expect(revokeAllPrincipalSessions(7, 'staff', revokeAll.executor)).resolves.toBe(2);

    const invalidAll = createFakeUpdateExecutor([]);
    await expect(revokeAllPrincipalSessions(0, undefined, invalidAll.executor)).resolves.toBe(0);
    expect(invalidAll.update).not.toHaveBeenCalled();
  });
});
