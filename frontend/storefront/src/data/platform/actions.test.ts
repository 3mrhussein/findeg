import { notFound, redirect } from 'next/navigation';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ok } from '@findeg/domain-errors';
import { PERMISSION_CODES, type SessionPayload } from '@findeg/identity';
import { z } from 'zod';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn<() => Promise<SessionPayload | null>>(),
  getFlag: vi.fn<(key: string) => Promise<boolean>>(),
}));

vi.mock('@lib/session', () => ({
  getSession: mocks.getSession,
}));

vi.mock('@findeg/platform', async () => {
  const actual = await vi.importActual<typeof import('@findeg/platform')>('@findeg/platform');
  return {
    ...actual,
    flags: {
      ...actual.flags,
      get: mocks.getFlag,
    },
  };
});

import { defineAction } from '../_shared/define-action';
import { getFeatureFlagStatusAction } from './actions';

function makeSession(overrides: Partial<SessionPayload> = {}): SessionPayload {
  return {
    userId: 101,
    portalRole: 'customer',
    user: {
      email: 'customer@example.com',
      firstName: 'Ada',
      lastName: 'Lovelace',
      fullName: 'Ada Lovelace',
    },
    actorType: 'user',
    activeRoleIds: [],
    permissionCodes: [],
    ...overrides,
  };
}

describe('storefront defineAction and reference action', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('rejects invalid input with VALIDATION_INVALID_INPUT before calling handler', async () => {
    const result = await getFeatureFlagStatusAction({ key: 'INVALID KEY!' });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('VALIDATION_INVALID_INPUT');
      expect(Array.isArray(result.error.details?.issues)).toBe(true);
    }
    expect(mocks.getFlag).not.toHaveBeenCalled();
  });

  it('reads feature flag status for valid public input', async () => {
    mocks.getFlag.mockResolvedValueOnce(true);

    const result = await getFeatureFlagStatusAction({ key: 'checkout.v2' });

    expect(result).toEqual(ok({ key: 'checkout.v2', enabled: true }));
    expect(mocks.getFlag).toHaveBeenCalledWith('checkout.v2');
  });

  it('returns AUTH_UNAUTHENTICATED when a protected realm has no session even with invalid input', async () => {
    mocks.getSession.mockResolvedValue(null);

    const customerAction = defineAction({
      realm: { realm: 'customer' },
      input: z.object({ id: z.number() }),
      handler: ({ input }) => ok(input.id),
    });

    expect(await customerAction({ id: 'not-a-number' as unknown as number })).toEqual({
      ok: false,
      error: { code: 'AUTH_UNAUTHENTICATED' },
    });
  });

  it('returns AUTH_FORBIDDEN on wrong realm or missing staff permission even with invalid input', async () => {
    const staffAction = defineAction({
      realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_ROLES_WRITE },
      input: z.object({ ok: z.boolean() }),
      handler: ({ actor }) => ok(actor.userId),
    });
    const customerAction = defineAction({
      realm: { realm: 'customer' },
      input: z.object({ required: z.string().min(3) }),
      handler: ({ actor }) => ok(actor.userId),
    });
    const partnerAction = defineAction({
      realm: { realm: 'partner' },
      input: z.object({ required: z.string().min(3) }),
      handler: ({ actor }) => ok(actor.email),
    });
    const guestAction = defineAction({
      realm: { realm: 'guest-order' },
      input: z.object({ required: z.string().min(3) }),
      handler: ({ actor }) => ok(actor.subjectId ?? null),
    });

    mocks.getSession.mockResolvedValueOnce(
      makeSession({ portalRole: 'staff', permissionCodes: [PERMISSION_CODES.ADMIN_ROLES_READ] }),
    );
    expect(await staffAction({ ok: 'invalid' as unknown as boolean })).toEqual({
      ok: false,
      error: { code: 'AUTH_FORBIDDEN' },
    });

    mocks.getSession.mockResolvedValueOnce(makeSession({ actorType: 'guest' }));
    expect(await customerAction({ required: '' })).toEqual({
      ok: false,
      error: { code: 'AUTH_FORBIDDEN' },
    });

    mocks.getSession.mockResolvedValueOnce(makeSession({ actorType: 'guest' }));
    expect(await partnerAction({ required: '' })).toEqual({
      ok: false,
      error: { code: 'AUTH_FORBIDDEN' },
    });

    mocks.getSession.mockResolvedValueOnce(makeSession({ actorType: 'user' }));
    expect(await guestAction({ required: '' })).toEqual({
      ok: false,
      error: { code: 'AUTH_FORBIDDEN' },
    });
  });

  it('passes typed actor on valid protected realm calls', async () => {
    const staffAction = defineAction({
      realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_ROLES_WRITE },
      input: z.object({}),
      handler: ({ actor }) => ok({ realm: actor.realm, userId: actor.userId }),
    });
    const customerAction = defineAction({
      realm: { realm: 'customer' },
      input: z.object({}),
      handler: ({ actor }) => ok({ realm: actor.realm, userId: actor.userId }),
    });
    const partnerAction = defineAction({
      realm: { realm: 'partner' },
      input: z.object({}),
      handler: ({ actor }) => ok({ realm: actor.realm, email: actor.email }),
    });
    const guestAction = defineAction({
      realm: { realm: 'guest-order' },
      input: z.object({}),
      handler: ({ actor }) => ok({ realm: actor.realm, subjectId: actor.subjectId }),
    });

    mocks.getSession.mockResolvedValueOnce(
      makeSession({
        portalRole: 'staff',
        permissionCodes: [PERMISSION_CODES.ADMIN_ROLES_WRITE],
      }),
    );
    expect(await staffAction({})).toEqual(ok({ realm: 'staff', userId: 101 }));

    mocks.getSession.mockResolvedValueOnce(makeSession());
    expect(await customerAction({})).toEqual(ok({ realm: 'customer', userId: 101 }));

    mocks.getSession.mockResolvedValueOnce(makeSession());
    expect(await partnerAction({})).toEqual(
      ok({ realm: 'partner', email: 'customer@example.com' }),
    );

    mocks.getSession.mockResolvedValueOnce(
      makeSession({ actorType: 'guest', subjectId: 'guest-order-1' }),
    );
    expect(await guestAction({})).toEqual(ok({ realm: 'guest-order', subjectId: 'guest-order-1' }));
  });

  it('lets Next.js redirect and notFound control-flow signals pass through', async () => {
    const redirectAction = defineAction({
      realm: { realm: 'public' },
      input: z.object({}),
      handler: () => {
        redirect('/destination');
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
