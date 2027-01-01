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
  productionBrowserSourceMaps: process.env.VERIFY_CLIENT_BUNDLE === '1',
  // Turbopack bundles TypeScript workspace packages automatically; pure Money/UI are client-safe.
  transpilePackages: ['@findeg/ui'],
  // Orders stays bundled: its public exports are TypeScript source and its UI entry is pure.
  // External packages use native server require; this setting does not enforce client safety.
  serverExternalPackages: [
    '@findeg/backend', // Keep backend external to avoid bundling infrastructure
    'postgres',
    'drizzle-orm',
    'bcryptjs',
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

  // Turbopack configuration for monorepo support
  turbopack: {
    // Set root to monorepo root to resolve cross-package dependencies
    // This allows Turbopack to properly resolve @backend package imports
    root: path.join(__dirname, '../..'),
  },
};

export default withNextIntl(nextConfig);
