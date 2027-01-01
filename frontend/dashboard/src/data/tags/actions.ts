'use server';

import { updateTag } from 'next/cache';
import {
  bulkDeleteTags,
  bulkUpdateTagStatus,
  checkTagSlugAvailable,
  createTag,
  deleteTag,
  getTagProductCount,
  listDistinctTagGroups,
  TagInputSchema,
  toggleTagStatus,
  updateTag as updateCatalogTag,
} from '@findeg/catalog';
import { ok } from '@findeg/domain-errors';
import { PERMISSION_CODES } from '@findeg/identity';
import { z } from 'zod';
import { defineAction } from '../_shared/define-action';

const UPDATE_TAG_SCHEMA = z.object({
  id: z.number().int().positive(),
  input: TagInputSchema,
});

const TAG_ID_SCHEMA = z.object({
  id: z.number().int().positive(),
});

const BULK_TAG_STATUS_SCHEMA = z.object({
  ids: z.array(z.number().int().positive()),
  isActive: z.boolean(),
});

const BULK_TAG_IDS_SCHEMA = z.object({
  ids: z.array(z.number().int().positive()),
});

const CHECK_TAG_SLUG_SCHEMA = z.object({
  slug: z.string().trim().min(1),
  excludeId: z.number().int().positive().optional(),
});

export const createTagAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_TAGS_WRITE },
  input: TagInputSchema,
  handler: async ({ input, actor }) => {
    const result = await createTag({ userId: actor.userId }, input);
    if (result.ok) updateTag('tags');
    return result;
  },
});

export const updateTagAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_TAGS_WRITE },
  input: UPDATE_TAG_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await updateCatalogTag({ userId: actor.userId }, input.id, input.input);
    if (result.ok) updateTag('tags');
    return result;
  },
});

export const deleteTagAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_TAGS_WRITE },
  input: TAG_ID_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await deleteTag({ userId: actor.userId }, input.id);
    if (result.ok) updateTag('tags');
    return result;
  },
});

export const bulkUpdateTagsStatusAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_TAGS_WRITE },
  input: BULK_TAG_STATUS_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await bulkUpdateTagStatus(
      { userId: actor.userId },
      { ids: input.ids, isActive: input.isActive },
    );
    if (result.ok) updateTag('tags');
    return result;
  },
});

export const bulkDeleteTagsAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_TAGS_WRITE },
  input: BULK_TAG_IDS_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await bulkDeleteTags({ userId: actor.userId }, input.ids);
    if (result.ok) updateTag('tags');
    return result;
  },
});

export const toggleTagStatusAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_TAGS_WRITE },
  input: TAG_ID_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await toggleTagStatus({ userId: actor.userId }, input.id);
    if (result.ok) updateTag('tags');
    return result;
  },
});

export const getTagProductCountAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_TAGS_READ },
  input: TAG_ID_SCHEMA,
  handler: async ({ input }) => {
    const count = await getTagProductCount(input.id);
    return ok({ count });
  },
});

export const getDistinctTagGroupsAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_TAGS_READ },
  input: z.object({}).optional(),
  handler: async () => {
    const groups = await listDistinctTagGroups();
    return ok({ groups });
  },
});

export const checkTagSlugAvailableAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_TAGS_READ },
  input: CHECK_TAG_SLUG_SCHEMA,
  handler: async ({ input }) => {
    const available = await checkTagSlugAvailable(input.slug, input.excludeId);
    return ok({ available });
  },
});
