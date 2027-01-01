/**
 * Collection Queries (Dashboard Data Layer)
 *
 * Uncached staff reads calling `@findeg/catalog` directly.
 */
import 'server-only';
import {
  getAdminCollectionById,
  getAdminCollections,
  type AdminCollectionRow,
  type Collection,
  type Tag,
} from '@findeg/catalog';

function toCollectionDto(row: AdminCollectionRow): Collection {
  return {
    id: row.id,
    slug: row.slug,
    localizedTitle: {
      en: row.localizedTitle.en ?? '',
      ...(row.localizedTitle.ar !== undefined ? { ar: row.localizedTitle.ar } : {}),
    },
    ...(row.localizedSubtitle
      ? {
          localizedSubtitle: {
            en: row.localizedSubtitle.en ?? '',
            ...(row.localizedSubtitle.ar !== undefined ? { ar: row.localizedSubtitle.ar } : {}),
          },
        }
      : {}),
    ...(row.heroImageUrl ? { heroImageUrl: row.heroImageUrl } : {}),
    sortOrder: row.sortOrder,
    isActive: row.isActive,
  };
}

export async function getCollections(includeInactive: boolean = true): Promise<Collection[]> {
  const rows = await getAdminCollections(includeInactive);
  return rows.map(toCollectionDto);
}

export async function getCollectionById(
  id: number,
): Promise<(Collection & { tags: Tag[] }) | null> {
  const row = await getAdminCollectionById(id);
  if (!row) return null;
  return {
    ...toCollectionDto(row),
    tags: row.tags.map((t) => ({
      ...t,
      icon: t.icon ?? undefined,
      color: t.color ?? undefined,
      scope: t.scope as Tag['scope'],
    })),
  };
}
