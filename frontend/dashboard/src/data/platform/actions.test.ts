import { notFound, redirect } from 'next/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ok } from '@findeg/domain-errors';
import { PERMISSION_CODES, type SessionPayload } from '@findeg/identity';
import { z } from 'zod';

const fakeTx = { rollback: vi.fn() };

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<SessionPayload | null>>(),
  getFlag: vi.fn(),
  setFlag: vi.fn(),
  recordAudit: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock('@lib/session', () => ({
  getSession: mocks.getSession,
}));

vi.mock('@findeg/platform', async () => {
  const actual = await vi.importActual<typeof import('@findeg/platform')>('@findeg/platform');
  return {
    ...actual,
    withTransaction: mocks.withTransaction,
    flags: {
      ...actual.flags,
      get: mocks.getFlag,
      set: mocks.setFlag,
    },
    audit: {
      ...actual.audit,
      record: mocks.recordAudit,
    },
  };
});

import { defineAction } from '../_shared/define-action';
import { setFeatureFlagAction } from './actions';

function makeStaffSession(overrides: Partial<SessionPayload> = {}): SessionPayload {
  return {
    userId: 7,
    portalRole: 'staff',
    user: {
      email: 'admin@findeg.test',
      firstName: 'Grace',
      lastName: 'Hopper',
      fullName: 'Grace Hopper',
    },
    actorType: 'user',
    activeRoleIds: ['admin'],
    permissionCodes: [PERMISSION_CODES.ADMIN_ROLES_WRITE],
    ...overrides,
  };
}

describe('dashboard defineAction and reference action', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.withTransaction.mockImplementation(async (fn: (tx: typeof fakeTx) => Promise<unknown>) =>
      fn(fakeTx),
    );
  });

  it('rejects invalid input with VALIDATION_INVALID_INPUT for an authorized staff caller', async () => {
    mocks.getSession.mockResolvedValueOnce(makeStaffSession());

    const result = await setFeatureFlagAction({ key: '', enabled: true });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION_INVALID_INPUT');
      expect(Array.isArray(result.error.details?.issues)).toBe(true);
    }
    expect(mocks.setFlag).not.toHaveBeenCalled();
  });

  it('returns AUTH_UNAUTHENTICATED when no staff session exists even with invalid input', async () => {
    mocks.getSession.mockResolvedValueOnce(null);

    const result = await setFeatureFlagAction({ key: '', enabled: true });

    expect(result).toEqual({
      ok: false,
      error: { code: 'AUTH_UNAUTHENTICATED' },
    });
    expect(mocks.setFlag).not.toHaveBeenCalled();
  });

  it('returns AUTH_FORBIDDEN for customer sessions or missing permission even with invalid input', async () => {
    mocks.getSession.mockResolvedValueOnce(
      makeStaffSession({ portalRole: 'customer', activeRoleIds: [], permissionCodes: [] }),
    );
    expect(await setFeatureFlagAction({ key: '', enabled: true })).toEqual({
      ok: false,
      error: { code: 'AUTH_FORBIDDEN' },
    });

    mocks.getSession.mockResolvedValueOnce(
      makeStaffSession({ permissionCodes: [PERMISSION_CODES.ADMIN_ROLES_READ] }),
    );
    expect(await setFeatureFlagAction({ key: '', enabled: true })).toEqual({
      ok: false,
      error: { code: 'AUTH_FORBIDDEN' },
    });
    expect(mocks.setFlag).not.toHaveBeenCalled();
  });

  it('updates flag and writes audit record inside one transaction on authorized staff call', async () => {
    mocks.getSession.mockResolvedValueOnce(makeStaffSession());
    mocks.getFlag.mockResolvedValueOnce(false);
    mocks.setFlag.mockResolvedValueOnce({
      id: 1,
      key: 'checkout.v2',
      enabled: true,
      description: 'enable v2',
      updatedByUserId: 7,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    mocks.recordAudit.mockResolvedValueOnce({ id: 1 });

    const result = await setFeatureFlagAction({
      key: 'checkout.v2',
      enabled: true,
      description: 'enable v2',
    });

    expect(result).toEqual(ok({ key: 'checkout.v2', enabled: true, updatedByUserId: 7 }));
    expect(mocks.withTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.getFlag).toHaveBeenCalledWith('checkout.v2', fakeTx);
    expect(mocks.setFlag).toHaveBeenCalledWith(
      {
        key: 'checkout.v2',
        enabled: true,
        description: 'enable v2',
        updatedByUserId: 7,
      },
      fakeTx,
    );
    expect(mocks.recordAudit).toHaveBeenCalledWith(fakeTx, {
      adminUserId: 7,
      entityType: 'FeatureFlag',
      entityId: 'checkout.v2',
      action: 'set',
      oldValues: { enabled: false },
      newValues: { enabled: true },
    });
  });

  it('supports customer, partner, and guest-order realm refusals and actors', async () => {
    const customerAction = defineAction({
      realm: { realm: 'customer' },
      input: z.object({}),
      handler: ({ actor }) => ok(actor.userId),
    });
    const partnerAction = defineAction({
      realm: { realm: 'partner' },
      input: z.object({}),
      handler: ({ actor }) => ok(actor.email),
    });
    const guestAction = defineAction({
      realm: { realm: 'guest-order' },
      input: z.object({}),
      handler: ({ actor }) => ok(actor.subjectId ?? null),
    });

    mocks.getSession.mockResolvedValueOnce(makeStaffSession());
    expect(await customerAction({})).toEqual({ ok: false, error: { code: 'AUTH_FORBIDDEN' } });

    mocks.getSession.mockResolvedValueOnce(makeStaffSession({ actorType: 'guest' }));
    expect(await partnerAction({})).toEqual({ ok: false, error: { code: 'AUTH_FORBIDDEN' } });

    mocks.getSession.mockResolvedValueOnce(makeStaffSession({ actorType: 'user' }));
    expect(await guestAction({})).toEqual({ ok: false, error: { code: 'AUTH_FORBIDDEN' } });

    mocks.getSession.mockResolvedValueOnce(
      makeStaffSession({ portalRole: 'customer', actorType: 'guest', subjectId: 'guest-1' }),
    );
    expect(await guestAction({})).toEqual(ok('guest-1'));
  });

  it('lets Next.js redirect and notFound control-flow signals pass through', async () => {
    const redirectAction = defineAction({
      realm: { realm: 'public' },
      input: z.object({}),
      handler: () => {
        redirect('/login');
      },
    });
    const notFoundAction = defineAction({
      realm: { realm: 'public' },
      input: z.object({}),
      handler: () => {
        notFound();
      },
    });

    await expect(redirectAction({})).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_REDIRECT'),
    });
    await expect(notFoundAction({})).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_HTTP_ERROR_FALLBACK;404'),
    });
  });
});
