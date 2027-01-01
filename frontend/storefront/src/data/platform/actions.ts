'use server';

import { ok } from '@findeg/domain-errors';
import { flags } from '@findeg/platform';
import { z } from 'zod';
import { defineAction } from '../_shared/define-action';

const FLAG_KEY_SCHEMA = z.object({
  key: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[a-z0-9][a-z0-9._-]*$/),
});

/**
 * Reference Server Action built with `defineAction` (ADR-0023).
 * Explicitly opts into the `public` realm and reads a boolean flag from `@findeg/platform`.
 */
export const getFeatureFlagStatusAction = defineAction({
  realm: { realm: 'public' },
  input: FLAG_KEY_SCHEMA,
  handler: async ({ input }) => {
    const enabled = await flags.get(input.key);
    return ok({ key: input.key, enabled });
  },
});
