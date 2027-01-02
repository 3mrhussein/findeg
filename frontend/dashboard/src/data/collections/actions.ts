'use server';

import { updateTag } from 'next/cache';
import {
  checkCollectionSlugAvailable,
  CollectionInputSchema,
  createCollection,
  deleteCollection,
  reorderCollections,
  updateCollection,
} from '@findeg/catalog';
import { ok } from '@findeg/domain-errors';
import { PERMISSION_CODES } from '@findeg/identity';
import { z } from 'zod';
import { defineAction } from '../_shared/define-action';

const UPDATE_COLLECTION_SCHEMA = z.object({
  id: z.number().int().positive(),
  input: CollectionInputSchema,
});

const COLLECTION_ID_SCHEMA = z.object({
  id: z.number().int().positive(),
});

const REORDER_COLLECTIONS_SCHEMA = z.object({
  updates: z.array(
    z.object({
      id: z.number().int().positive(),
      sortOrder: z.number().int().min(0),
    }),
  ),
});

const CHECK_COLLECTION_SLUG_SCHEMA = z.object({
  slug: z.string().trim().min(1),
  excludeId: z.number().int().positive().optional(),
});

export const createCollectionAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_COLLECTIONS_WRITE },
  input: CollectionInputSchema,
  handler: async ({ input, actor }) => {
    const result = await createCollection({ userId: actor.userId }, input);
    if (result.ok) updateTag('collections');
    return result;
  },
});

export const updateCollectionAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_COLLECTIONS_WRITE },
  input: UPDATE_COLLECTION_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await updateCollection({ userId: actor.userId }, input.id, input.input);
    if (result.ok) updateTag('collections');
    return result;
  },
});

export const deleteCollectionAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_COLLECTIONS_WRITE },
  input: COLLECTION_ID_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await deleteCollection({ userId: actor.userId }, input.id);
    if (result.ok) updateTag('collections');
    return result;
  },
});

export const reorderCollectionsAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_COLLECTIONS_WRITE },
  input: REORDER_COLLECTIONS_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await reorderCollections({ userId: actor.userId }, input.updates);
    if (result.ok) updateTag('collections');
    return result;
  },
});

export const checkCollectionSlugAvailableAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_COLLECTIONS_READ },
  input: CHECK_COLLECTION_SLUG_SCHEMA,
  handler: async ({ input }) => {
    const available = await checkCollectionSlugAvailable(input.slug, input.excludeId);
    return ok({ available });
  },
});
