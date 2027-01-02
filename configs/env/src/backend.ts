import { z } from 'zod';
import { baseSchema, loadEnv, validateEnv } from './core';

loadEnv();

const DEV_CHECKOUT_QUOTE_SECRET = 'findeg-dev-checkout-quote-secret-not-for-prod';
const DEV_REVALIDATE_SECRET = 'findeg-dev-revalidate-secret-not-for-prod';

const backendSchema = z
  .object({
    ...baseSchema,
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(32).optional(),
    JWT_REFRESH_SECRET: z.string().min(32).optional(),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().default('no-reply@findeg.com'),
    EMAIL_FROM_NAME: z.string().default('Findeg'),
    /** Mail delivery adapter; `'log'` emits PII-free structured JSON instead of sending via Resend. */
    MAIL_ADAPTER: z.enum(['resend', 'log']).optional(),
    /** Signs Guest Order Access codes' hashes and the order cookie; guest access fails closed when unset. */
    GUEST_ACCESS_SECRET: z.string().min(32).optional(),
    /** Signs stateless 15-minute checkout quote tokens; required when APP_ENV is staging or production. */
    CHECKOUT_QUOTE_SECRET: z.string().min(32).optional(),
    /** Shared secret authenticating worker-to-storefront POST /api/internal/revalidate; required in staging/production. */
    REVALIDATE_SECRET: z.string().min(32).optional(),
    /** Internal URL of the storefront process used by the worker to call /api/internal/revalidate. */
    STOREFRONT_INTERNAL_URL: z.url().optional(),
    /** Shared HTTP Basic Auth password protecting staging; required when APP_ENV is staging. */
    STAGING_BASIC_AUTH_PASSWORD: z.string().min(1).optional(),
    /** Password assigned to seeded accounts when APP_ENV is staging (validated by seed scripts with no fallback). */
    STAGING_SEED_STAFF_PASSWORD: z.string().min(1).optional(),
    /** Consistent Next.js Server Actions encryption key across staging/production instances. */
    NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: z.string().min(1).optional(),
    /** Optional comma-separated host allowlist for Server Actions behind a reverse proxy. */
    SERVER_ACTIONS_ALLOWED_ORIGINS: z.string().optional(),
    NEXT_PUBLIC_APP_URL: z.url(),
    NEXT_PUBLIC_SITE_URL: z.url(),
  })
  .superRefine((values, ctx) => {
    const isDeployed = values.APP_ENV === 'staging' || values.APP_ENV === 'production';
    if (isDeployed && !values.CHECKOUT_QUOTE_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['CHECKOUT_QUOTE_SECRET'],
        message: 'CHECKOUT_QUOTE_SECRET is required when APP_ENV is staging or production',
      });
    }
    if (isDeployed && !values.REVALIDATE_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['REVALIDATE_SECRET'],
        message: 'REVALIDATE_SECRET is required when APP_ENV is staging or production',
      });
    }
    if (values.APP_ENV === 'staging' && !values.STAGING_BASIC_AUTH_PASSWORD) {
      ctx.addIssue({
        code: 'custom',
        path: ['STAGING_BASIC_AUTH_PASSWORD'],
        message: 'STAGING_BASIC_AUTH_PASSWORD is required when APP_ENV is staging',
      });
    }
  });

const parsed = validateEnv(backendSchema);

export type BackendEnv = Omit<
  z.infer<typeof backendSchema>,
  'CHECKOUT_QUOTE_SECRET' | 'REVALIDATE_SECRET'
> & {
  CHECKOUT_QUOTE_SECRET: string;
  REVALIDATE_SECRET: string;
};

export const env: BackendEnv = {
  ...parsed,
  CHECKOUT_QUOTE_SECRET: parsed.CHECKOUT_QUOTE_SECRET ?? DEV_CHECKOUT_QUOTE_SECRET,
  REVALIDATE_SECRET: parsed.REVALIDATE_SECRET ?? DEV_REVALIDATE_SECRET,
};
export default env;
