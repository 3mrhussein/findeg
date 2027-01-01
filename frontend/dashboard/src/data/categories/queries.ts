/**
 * Category Queries (Dashboard Data Layer)
 *
 * Uncached staff reads calling `@findeg/catalog` directly.
 */
import 'server-only';
import { createCategoryService } from '@findeg/catalog';
import type { Locale } from '@findeg/domain';

export async function getCategories(locale: Locale) {
  const categories = createCategoryService();
  return categories.getAll(locale);
}

export async function getCategoryById(id: number, locale: Locale) {
  const categories = createCategoryService();
  return categories.getById(id, locale);
}
