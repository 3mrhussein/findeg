'use server';

import { revalidatePath, updateTag } from 'next/cache';
import {
  checkCategorySlugAvailable,
  createCategory,
  deleteCategory,
  moveCategoryDown,
  moveCategoryUp,
  reorderCategories,
  updateCategory,
} from '@findeg/catalog';
import { ok } from '@findeg/domain-errors';
import { PERMISSION_CODES } from '@findeg/identity';
import { z } from 'zod';
import { defineAction } from '../_shared/define-action';

const TRANSLATION_INPUT_SCHEMA = z.object({
  language: z.enum(['en', 'ar']),
  name: z.string(),
  description: z.string().optional(),
});

const CATEGORY_COMMAND_SCHEMA = z.object({
  slug: z.string().optional(),
  parentId: z
    .number()
    .int()
    .positive()
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  icon: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  sortOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
  localizedName: z.object({ en: z.string(), ar: z.string().optional() }).optional(),
  localizedDescription: z
    .object({ en: z.string().optional(), ar: z.string().optional() })
    .optional(),
  translations: z.array(TRANSLATION_INPUT_SCHEMA).optional(),
});

const UPDATE_CATEGORY_SCHEMA = z.object({
  id: z.number().int().positive(),
  input: CATEGORY_COMMAND_SCHEMA,
});

const CATEGORY_ID_SCHEMA = z.object({
  id: z.number().int().positive(),
});

const REORDER_CATEGORIES_SCHEMA = z.object({
  items: z.array(
    z.object({
      id: z.number().int().positive(),
      sortOrder: z.number().int().min(0),
    }),
  ),
});

const CHECK_CATEGORY_SLUG_SCHEMA = z.object({
  slug: z.string().trim().min(1),
  excludeId: z.number().int().positive().optional(),
});

function revalidateCategoryCaches(id?: number) {
  updateTag('categories');
  revalidatePath('/categories');
  if (id !== undefined) {
    revalidatePath(`/categories/${String(id)}`);
  }
}

export const createCategoryAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_CATEGORIES_WRITE },
  input: CATEGORY_COMMAND_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await createCategory({ userId: actor.userId }, input);
    if (result.ok) revalidateCategoryCaches();
    return result;
  },
});

export const updateCategoryAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_CATEGORIES_WRITE },
  input: UPDATE_CATEGORY_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await updateCategory({ userId: actor.userId }, input.id, input.input);
    if (result.ok) revalidateCategoryCaches(input.id);
    return result;
  },
});

export const deleteCategoryAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_CATEGORIES_WRITE },
  input: CATEGORY_ID_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await deleteCategory({ userId: actor.userId }, input.id);
    if (result.ok) revalidateCategoryCaches();
    return result;
  },
});

export const reorderCategoriesAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_CATEGORIES_WRITE },
  input: REORDER_CATEGORIES_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await reorderCategories({ userId: actor.userId }, input.items);
    if (result.ok) revalidateCategoryCaches();
    return result;
  },
});

export const moveCategoryUpAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_CATEGORIES_WRITE },
  input: CATEGORY_ID_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await moveCategoryUp({ userId: actor.userId }, input.id);
    if (result.ok) revalidateCategoryCaches();
    return result;
  },
});

export const moveCategoryDownAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_CATEGORIES_WRITE },
  input: CATEGORY_ID_SCHEMA,
  handler: async ({ input, actor }) => {
    const result = await moveCategoryDown({ userId: actor.userId }, input.id);
    if (result.ok) revalidateCategoryCaches();
    return result;
  },
});

export const checkCategorySlugAvailableAction = defineAction({
  realm: { realm: 'staff', permission: PERMISSION_CODES.ADMIN_CATEGORIES_READ },
  input: CHECK_CATEGORY_SLUG_SCHEMA,
  handler: async ({ input }) => {
    const available = await checkCategorySlugAvailable(input.slug, input.excludeId);
    return ok({ available });
  },
});
