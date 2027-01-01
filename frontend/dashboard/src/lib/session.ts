/**
 * Dashboard Session Management (Next.js Integration)
 *
 * Thin cookie adapter backed by server-side opaque hashed sessions in `identity.sessions`.
 * Uses a cookie name distinct from the storefront and deduplicates reads per request via React cache().
 */

import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import {
  STAFF_SESSION_TTL_SECONDS,
  createSession as createIdentitySession,
  resolveSession as resolveIdentitySession,
  revokeSession as revokeIdentitySession,
  type SessionPayload,
} from '@findeg/identity';

export const STAFF_SESSION_COOKIE_NAME = 'findeg_staff_session';

const readCachedSession = cache(async (): Promise<SessionPayload | null> => {
  const cookieStore = await cookies();
  const token = cookieStore.get(STAFF_SESSION_COOKIE_NAME)?.value;

  if (!token) {
    return null;
  }

  return resolveIdentitySession(token, { realm: 'staff' });
});

/**
 * Returns the live staff session resolved from `identity.sessions`.
 * Deduplicated within a single server request via React `cache()` (never cached across requests).
 */
export async function getSession(): Promise<SessionPayload | null> {
  return readCachedSession();
}

/**
 * Alias for getSession.
 */
export const extractSession = getSession;

/**
 * Creates a server-side opaque staff session in `identity.sessions` and sets the HttpOnly cookie.
 */
export async function createSession(payload: SessionPayload): Promise<void> {
  if (payload.portalRole !== 'staff') {
    throw new Error('Staff session required for dashboard authentication');
  }

  const created = await createIdentitySession({
    principalId: payload.userId,
    realm: 'staff',
  });

  const cookieStore = await cookies();
  cookieStore.set(STAFF_SESSION_COOKIE_NAME, created.token, {
    httpOnly: true,
    secure: process.env.APP_ENV === 'staging' || process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: STAFF_SESSION_TTL_SECONDS,
    path: '/',
  });
}

/**
 * Revokes the server-side session row (when a cookie token exists) and clears the cookie.
 */
export async function deleteSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(STAFF_SESSION_COOKIE_NAME)?.value;

  try {
    if (token) {
      await revokeIdentitySession(token);
    }
  } finally {
    cookieStore.delete(STAFF_SESSION_COOKIE_NAME);
  }
}

/**
 * Require valid session or throw error.
 * Use this in protected routes/actions.
 */
export async function requireSession(): Promise<SessionPayload> {
  const session = await getSession();

  if (!session?.userId) {
    throw new Error('Not authenticated');
  }

  return session;
}

/**
 * Convenience helper for extracting the authenticated staff user ID.
 */
export async function getUserId(): Promise<string | null> {
  const session = await getSession();
  return session?.userId ? String(session.userId) : null;
}
