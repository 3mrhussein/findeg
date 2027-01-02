import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import path from 'path';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const serverActionsAllowedOrigins = process.env.SERVER_ACTIONS_ALLOWED_ORIGINS?.split(',')
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0);

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
  deploymentId: process.env.NEXT_DEPLOYMENT_ID || process.env.GIT_SHA || undefined,
  ...(serverActionsAllowedOrigins && serverActionsAllowedOrigins.length > 0
    ? {
        experimental: {
          serverActions: {
            allowedOrigins: serverActionsAllowedOrigins,
          },
        },
      }
    : {}),
  // The build wrapper inspects emitted client modules, then removes these maps.
  productionBrowserSourceMaps: process.env.VERIFY_CLIENT_BUNDLE === '1',
  // Turbopack bundles TypeScript workspace packages automatically; pure UI is client-safe.
  transpilePackages: ['@findeg/ui'],
  // Native third-party dependencies stay external on the server. Client entry lint and build checks protect browser bundles.
  serverExternalPackages: [
    'postgres',
    'drizzle-orm',
    'bcryptjs',
    'jose',
    'jsonwebtoken',
    'sharp',
    'nodemailer',
  ],
  // Enable React Strict Mode
  reactStrictMode: true,
  // Enable React Compiler for automatic memoization (Next.js 16 stable)
  reactCompiler: true,

  // Image optimization configuration
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
    ],
  },
  // Cache Components - enabled for Next.js 16
  cacheComponents: true,
  cacheLife: {
    catalog: {
      stale: 60,
      revalidate: 900,
      expire: 86400,
    },
  },

  // Turbopack configuration for monorepo support
  turbopack: {
    // Set root to monorepo root to resolve cross-package dependencies
    root: path.join(__dirname, '../..'),
  },
};

export default withNextIntl(nextConfig);
