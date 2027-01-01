'use server';

import { revalidatePath, updateTag } from 'next/cache';
import {
  BrandInputSchema,
  checkBrandSlugAvailable,
  createBrand,
  deleteBrand,
  toggleBrandStatus,
  updateBrand,
} from '@findeg/catalog';
import { ok } from '@findeg/domain-errors';
import { PERMISSION_CODES } from '@findeg/identity';
import { z } from 'zod';
import { defineAction } from '../_shared/define-action';

const UPDATE_BRAND_ACTION_SCHEMA = z.object({
  id: z.number().int().positive(),
  input: BrandInputSchema,
});

const BRAND_ID_SCHEMA = z.object({
  id: z.number().int().positive(),
});

const CHECK_BRAND_SLUG_SCHEMA = z.object({
  slug: z.string().trim().min(1),
  excludeId: z.number().int().positive().optional(),
});

function revalidateBrandCaches() {
  updateTag('brands');
  revalidatePath('/brands');
}

export const createBrandAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_BRANDS_WRITE },
  input: BrandInputSchema,
  handler: async ({ input, actor }) => {
    const result = await createBrand({ userId: actor.userId }, input);
    if (result.ok) revalidateBrandCaches();
    return result;
  },
});

export const updateBrandAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_BRANDS_WRITE },
  input: UPDATE_BRAND_ACTION_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await updateBrand({ userId: actor.userId }, input.id, input.input);
    if (result.ok) revalidateBrandCaches();
    return result;
  },
});

export const deleteBrandAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_BRANDS_WRITE },
  input: BRAND_ID_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await deleteBrand({ userId: actor.userId }, input.id);
    if (result.ok) revalidateBrandCaches();
    return result;
  },
});

export const toggleBrandStatusAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_BRANDS_WRITE },
  input: BRAND_ID_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await toggleBrandStatus({ userId: actor.userId }, input.id);
    if (result.ok) revalidateBrandCaches();
    return result;
  },
});

export const checkBrandSlugAvailableAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_BRANDS_READ },
  input: CHECK_BRAND_SLUG_SCHEMA,
  handler: async ({ input }) => {
    const available = await checkBrandSlugAvailable(input.slug, input.excludeId);
    return ok({ available });
  },
});
