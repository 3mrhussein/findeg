/**
 * Tag Queries (Dashboard Data Layer)
 *
 * Uncached staff reads calling `@findeg/catalog` directly.
 */
import 'server-only';
import { createTagService } from '@findeg/catalog';

export async function getAllTags() {
  const tags = createTagService();
  return tags.getAllTags();
}

export async function getAllTagsGrouped() {
  const tags = createTagService();
  return tags.getGroupedTags();
}
