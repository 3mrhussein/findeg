import { timingSafeEqual } from 'node:crypto';
import { type NextRequest, NextResponse } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';

const handleI18nRouting = createMiddleware(routing);

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function constantTimeEqualStrings(supplied: string, expected: string): boolean {
  const suppliedBuf = Buffer.from(supplied, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const length = Math.max(suppliedBuf.length, expectedBuf.length);
  const paddedSupplied = Buffer.alloc(length);
  const paddedExpected = Buffer.alloc(length);
  suppliedBuf.copy(paddedSupplied);
  expectedBuf.copy(paddedExpected);
  return (
    timingSafeEqual(paddedSupplied, paddedExpected) && suppliedBuf.length === expectedBuf.length
  );
}

function isAuthorizedBasicAuth(
  authHeader: string | null,
  expectedPassword: string | undefined,
): boolean {
  if (!expectedPassword) {
    return false;
  }
  if (!authHeader) {
    return false;
  }
  const match = /^Basic\s+(\S+)$/i.exec(authHeader.trim());
  const encoded = match?.at(1);
  if (!encoded || !BASE64_RE.test(encoded)) {
    return false;
  }
  const decoded = Buffer.from(encoded, 'base64').toString('utf8');
  const separatorIndex = decoded.indexOf(':');
  if (separatorIndex === -1) {
    return false;
  }
  const suppliedPassword = decoded.slice(separatorIndex + 1);
  return constantTimeEqualStrings(suppliedPassword, expectedPassword);
}

function isNonI18nPath(pathname: string): boolean {
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/trpc' ||
    pathname.startsWith('/trpc/')
  );
}

function withNoIndex(response: NextResponse): NextResponse {
  response.headers.set('X-Robots-Tag', 'noindex');
  return response;
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const isStaging = process.env.APP_ENV === 'staging';

  if (isStaging && pathname !== '/api/health') {
    const authorized = isAuthorizedBasicAuth(
      request.headers.get('authorization'),
      process.env.STAGING_BASIC_AUTH_PASSWORD,
    );
    if (!authorized) {
      return withNoIndex(
        new NextResponse('Authentication required', {
          status: 401,
          headers: {
            'WWW-Authenticate': 'Basic realm="FindEg Staging"',
          },
        }),
      );
    }
  }

  const response = isNonI18nPath(pathname) ? NextResponse.next() : handleI18nRouting(request);
  return isStaging ? withNoIndex(response) : response;
}

export const config = {
  // Cover pages, Server Action POSTs, and /api/* while excluding static Next/asset files.
  matcher: [
    '/((?!_next/static|_next/image|_vercel|favicon\\.ico|.*\\.(?:png|jpg|jpeg|gif|webp|svg|ico|css|js|map|woff|woff2|ttf|eot)$).*)',
  ],
};
