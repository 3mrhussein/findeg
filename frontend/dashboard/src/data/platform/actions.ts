'use server';

import { ok } from '@findeg/domain-errors';
import { PERMISSION_CODES } from '@findeg/identity';
import { audit, flags, withTransaction } from '@findeg/platform';
import { z } from 'zod';
import { defineAction } from '../_shared/define-action';

const SET_FEATURE_FLAG_SCHEMA = z.object({
  key: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[a-z0-9][a-z0-9._-]*$/),
  enabled: z.boolean(),
  description: z.string().max(500).nullable().optional(),
});

/**
 * Reference Server Action built with `defineAction` (ADR-0023).
 * Updates a feature flag and appends an audit record inside one transaction.
 */
export const setFeatureFlagAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_ROLES_WRITE },
  input: SET_FEATURE_FLAG_SCHEMA,
  handler: async ({ input, actor }) => {
    const row = await withTransaction(async (tx) => {
      const previous = await flags.get(input.key, tx);
      const updated = await flags.set(
        {
          key: input.key,
          enabled: input.enabled,
          description: input.description,
          updatedByUserId: actor.userId,
        },
        tx,
      );
      await audit.record(tx, {
        adminUserId: actor.userId,
        entityType: 'FeatureFlag',
        entityId: input.key,
        action: 'set',
        oldValues: { enabled: previous },
        newValues: { enabled: updated.enabled },
      });
      return updated;
    });

    return ok({
      key: row.key,
      enabled: row.enabled,
      updatedByUserId: row.updatedByUserId,
    });
  },
});
