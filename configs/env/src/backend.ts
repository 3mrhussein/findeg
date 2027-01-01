import { z } from 'zod';
import { baseSchema, loadEnv, validateEnv } from './core';

loadEnv();

const DEV_CHECKOUT_QUOTE_SECRET = 'findeg-dev-checkout-quote-secret-not-for-prod';

const backendSchema = z
  .object({
    ...baseSchema,
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(32).optional(),
    JWT_REFRESH_SECRET: z.string().min(32).optional(),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().default('no-reply@findeg.com'),
    EMAIL_FROM_NAME: z.string().default('Findeg'),
    /** Bearer secret for POST /api/internal/outbox/drain; the sweeper rejects every call when unset. */
    OUTBOX_SWEEPER_SECRET: z.string().min(16).optional(),
    /** Signs Guest Order Access codes' hashes and the order cookie; guest access fails closed when unset. */
    GUEST_ACCESS_SECRET: z.string().min(32).optional(),
    /** Signs stateless 15-minute checkout quote tokens; required when APP_ENV is staging or production. */
    CHECKOUT_QUOTE_SECRET: z.string().min(32).optional(),
    NEXT_PUBLIC_APP_URL: z.url(),
    NEXT_PUBLIC_SITE_URL: z.url(),
  })
  .superRefine((values, ctx) => {
    const isDeployed = process.env.APP_ENV === 'staging' || process.env.APP_ENV === 'production';
    if (isDeployed && !values.CHECKOUT_QUOTE_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['CHECKOUT_QUOTE_SECRET'],
        message: 'CHECKOUT_QUOTE_SECRET is required when APP_ENV is staging or production',
      });
    }
  });

const parsed = validateEnv(backendSchema);

export type BackendEnv = Omit<z.infer<typeof backendSchema>, 'CHECKOUT_QUOTE_SECRET'> & {
  CHECKOUT_QUOTE_SECRET: string;
};

export const env: BackendEnv = {
  ...parsed,
  CHECKOUT_QUOTE_SECRET: parsed.CHECKOUT_QUOTE_SECRET ?? DEV_CHECKOUT_QUOTE_SECRET,
};
export default env;
