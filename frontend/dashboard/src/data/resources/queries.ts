/**
 * Resource Management Queries (Dashboard Data Layer)
 *
 * Uncached staff reads for tags, brands, categories used in forms and management.
 */
import 'server-only';
import { createCategoryService, createTagService, getAdminBrands } from '@findeg/catalog';
import type { Locale } from '@findeg/domain';

export async function getAllCategories(locale: Locale = 'en') {
  const categories = createCategoryService();
  return categories.getAll(locale);
}

export async function getAllBrands(activeOnly: boolean = false, locale: Locale = 'en') {
  return getAdminBrands(activeOnly, locale);
}

export async function getAllTags(_locale: Locale = 'en') {
  const tags = createTagService();
  return tags.getAllTags();
}

export async function getAllTagsGrouped(
  _locale: Locale = 'en',
): Promise<Record<string, import('@findeg/catalog').Tag[]>> {
  const tags = createTagService();
  return tags.getGroupedTags();
}
