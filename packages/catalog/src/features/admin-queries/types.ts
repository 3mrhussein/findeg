import type { categories, collections, tags } from '@findeg/db/schema/catalog';
import type { Brand } from '../catalog-brand';
import type {
  ProductEditData,
  ProductListFilters,
  ProductListItem,
  ProductListResult,
} from '../commands/types';

export type AdminCategoryRow = typeof categories.$inferSelect;
export type AdminCategoryTreeNode = AdminCategoryRow & {
  productCount: number;
  children?: AdminCategoryTreeNode[];
};
export type AdminCollectionRow = typeof collections.$inferSelect;
export type AdminCollectionWithTags = AdminCollectionRow & { tags: AdminTagRow[] };
export type AdminTagRow = typeof tags.$inferSelect;

export interface AdminCatalogCounts {
  readonly totalProducts: number;
  readonly totalCategories: number;
  readonly totalBrands: number;
}

export type {
  Brand as AdminBrand,
  ProductEditData,
  ProductListFilters,
  ProductListItem,
  ProductListResult,
};
