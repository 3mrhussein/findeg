import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionPayload } from '@findeg/identity';

const mocks = vi.hoisted(() => {
  const cookieValues = new Map<string, string>();
  const cookieStore = {
    get: vi.fn((name: string) => {
      const value = cookieValues.get(name);
      return value === undefined ? undefined : { name, value };
    }),
    set: vi.fn(),
    delete: vi.fn(),
  };

  let activeCacheStore: Map<string, Promise<unknown>> | null = null;
  const cacheSpy = vi.fn((fn: (...args: unknown[]) => unknown) => {
    return (...args: unknown[]) => {
      if (!activeCacheStore) {
        return fn(...args);
      }
      const key = JSON.stringify(args);
      if (!activeCacheStore.has(key)) {
        activeCacheStore.set(key, Promise.resolve(fn(...args)));
      }
      return activeCacheStore.get(key);
    };
  });

  return {
    cookieValues,
    cookieStore,
    cookies: vi.fn(async () => cookieStore),
    createSession: vi.fn(),
    resolveSession: vi.fn(),
    revokeSession: vi.fn(),
    cacheSpy,
    runInRequestScope<T>(fn: () => Promise<T>): Promise<T> {
      const prev = activeCacheStore;
      activeCacheStore = new Map();
      return fn().finally(() => {
        activeCacheStore = prev;
      });
    },
  };
});

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return { ...actual, cache: mocks.cacheSpy };
});

vi.mock('next/headers', () => ({
  cookies: mocks.cookies,
}));

vi.mock('@findeg/identity', async () => {
  const actual = await vi.importActual<typeof import('@findeg/identity')>('@findeg/identity');
  return {
    ...actual,
    createSession: mocks.createSession,
    resolveSession: mocks.resolveSession,
    revokeSession: mocks.revokeSession,
  };
});

import {
  STAFF_SESSION_COOKIE_NAME,
  createSession,
  deleteSession,
  extractSession,
  getSession,
  getUserId,
  requireSession,
} from './session';

function makeStaffPayload(overrides: Partial<SessionPayload> = {}): SessionPayload {
  return {
    userId: 7,
    portalRole: 'staff',
    user: {
      email: 'staff@findeg.com',
      firstName: 'Amr',
      lastName: 'Admin',
      fullName: 'Amr Admin',
    },
    subjectId: '7',
    actorType: 'user',
    activeRoleIds: ['system_admin'],
    permissionCodes: ['admin.portal'],
    tokenVersion: 1,
    ...overrides,
  };
}

describe('dashboard opaque staff session adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cookieValues.clear();
    vi.unstubAllEnvs();
  });

  it('uses distinct findeg_staff_session cookie name and aliases extractSession to getSession', () => {
    expect(STAFF_SESSION_COOKIE_NAME).toBe('findeg_staff_session');
    expect(extractSession).toBe(getSession);
  });

  it('returns null without resolving when findeg_staff_session cookie is missing (even if admin_session exists)', async () => {
    mocks.cookieValues.set('admin_session', 'legacy-jwt');

    await expect(getSession()).resolves.toBeNull();
    expect(mocks.resolveSession).not.toHaveBeenCalled();
  });

  it('resolves findeg_staff_session token against staff realm', async () => {
    const payload = makeStaffPayload();
    mocks.cookieValues.set('findeg_staff_session', 'opaque-token-123');
    mocks.resolveSession.mockResolvedValueOnce(payload);

    await expect(getSession()).resolves.toEqual(payload);
    expect(mocks.resolveSession).toHaveBeenCalledWith('opaque-token-123', { realm: 'staff' });
  });

  it('deduplicates getSession within a single request via React cache() and never caches across requests', async () => {
    const firstPayload = makeStaffPayload({ userId: 7 });
    const secondPayload = makeStaffPayload({ userId: 9 });
    mocks.cookieValues.set('findeg_staff_session', 'opaque-token-abc');
    mocks.resolveSession.mockResolvedValueOnce(firstPayload).mockResolvedValueOnce(secondPayload);

    const withinFirstRequest = await mocks.runInRequestScope(async () => {
      const a = await getSession();
      const b = await getSession();
      return { a, b };
    });
    expect(withinFirstRequest.a).toEqual(firstPayload);
    expect(withinFirstRequest.b).toEqual(firstPayload);
    expect(mocks.resolveSession).toHaveBeenCalledTimes(1);

    const inSecondRequest = await mocks.runInRequestScope(() => getSession());
    expect(inSecondRequest).toEqual(secondPayload);
    expect(mocks.resolveSession).toHaveBeenCalledTimes(2);
  });

  it('creates a staff DB session and sets HttpOnly, SameSite=Lax, non-secure cookie locally', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('APP_ENV', 'local');
    mocks.createSession.mockResolvedValueOnce({
      token: 'fresh-raw-token',
      sessionId: 11,
      principalId: 7,
      realm: 'staff',
      expiresAt: new Date('2027-01-02T00:00:00.000Z'),
    });

    await createSession(makeStaffPayload());

    expect(mocks.createSession).toHaveBeenCalledWith({ principalId: 7, realm: 'staff' });
    expect(mocks.cookieStore.set).toHaveBeenCalledWith('findeg_staff_session', 'fresh-raw-token', {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24,
      path: '/',
    });
  });

  it('sets Secure cookie when APP_ENV=staging or NODE_ENV=production', async () => {
    mocks.createSession.mockResolvedValue({
      token: 'fresh-raw-token',
      sessionId: 11,
      principalId: 7,
      realm: 'staff',
      expiresAt: new Date('2027-01-02T00:00:00.000Z'),
    });

    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('APP_ENV', 'staging');
    await createSession(makeStaffPayload());
    expect(mocks.cookieStore.set).toHaveBeenLastCalledWith(
      'findeg_staff_session',
      'fresh-raw-token',
      expect.objectContaining({ secure: true, httpOnly: true, sameSite: 'lax' }),
    );

    vi.stubEnv('APP_ENV', 'local');
    vi.stubEnv('NODE_ENV', 'production');
    await createSession(makeStaffPayload());
    expect(mocks.cookieStore.set).toHaveBeenLastCalledWith(
      'findeg_staff_session',
      'fresh-raw-token',
      expect.objectContaining({ secure: true, httpOnly: true, sameSite: 'lax' }),
    );
  });

  it('refuses creating a staff session for a non-staff payload', async () => {
    await expect(
      createSession(
        makeStaffPayload({
          portalRole: 'customer',
          activeRoleIds: [],
          permissionCodes: [],
        }),
      ),
    ).rejects.toThrow(/staff session/i);
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.cookieStore.set).not.toHaveBeenCalled();
  });

  it('revokes DB session row and clears cookie on deleteSession', async () => {
    mocks.cookieValues.set('findeg_staff_session', 'token-to-revoke');
    mocks.revokeSession.mockResolvedValueOnce(true);

    await deleteSession();

    expect(mocks.revokeSession).toHaveBeenCalledWith('token-to-revoke');
    expect(mocks.cookieStore.delete).toHaveBeenCalledWith('findeg_staff_session');
  });

  it('skips DB revoke when cookie is absent and still clears cookie if revoke fails', async () => {
    await deleteSession();
    expect(mocks.revokeSession).not.toHaveBeenCalled();
    expect(mocks.cookieStore.delete).toHaveBeenCalledWith('findeg_staff_session');

    vi.clearAllMocks();
    mocks.cookieValues.set('findeg_staff_session', 'token-err');
    mocks.revokeSession.mockRejectedValueOnce(new Error('db unavailable'));

    await expect(deleteSession()).rejects.toThrow('db unavailable');
    expect(mocks.cookieStore.delete).toHaveBeenCalledWith('findeg_staff_session');
  });

  it('implements requireSession and getUserId helpers', async () => {
    await expect(requireSession()).rejects.toThrow('Not authenticated');
    await expect(getUserId()).resolves.toBeNull();

    const payload = makeStaffPayload({ userId: 42 });
    mocks.cookieValues.set('findeg_staff_session', 'valid-tok');
    mocks.resolveSession.mockResolvedValue(payload);

    await expect(requireSession()).resolves.toEqual(payload);
    await expect(getUserId()).resolves.toBe('42');
  });
});
