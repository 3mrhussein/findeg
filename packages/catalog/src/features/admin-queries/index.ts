import { and, asc, count, eq, ne } from 'drizzle-orm';
import {
  categories,
  collections,
  collectionTags,
  products,
  productTags,
  productVariants,
  tags,
} from '@findeg/db/schema/catalog';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../helpers/database';
import type { Brand } from '../catalog-brand';
import type {
  CatalogHealthStats,
  CategoryProductDistribution,
} from '../catalog-catalog-health-stats';
import {
  asTranslationMap,
  DEFAULT_LOCALE,
  pick,
  translationMapBy,
  type Locale,
} from '../catalog-locale';
import {
  countProductsByBrandId,
  getAdminProductForEditRaw,
  getAdminProductsListRaw,
  getAllBrands,
  getBrandById,
  getBrandBySlug,
  getBrandCountRaw,
  getCatalogHealthRaw,
  getCategoryCountRaw,
  getCategoryDistributionRaw,
  getProductCountRaw,
  type StockTotalsByVariantIdsPort,
} from '../catalog-queries';
import type {
  AdminCatalogCounts,
  AdminCategoryRow,
  AdminCategoryTreeNode,
  AdminCollectionRow,
  AdminCollectionWithTags,
  AdminTagRow,
  ProductEditData,
  ProductListFilters,
  ProductListItem,
  ProductListResult,
} from './types';

function mapBrandRow(
  row: Awaited<ReturnType<typeof getAllBrands>>[number],
  language: Locale = DEFAULT_LOCALE,
): Brand {
  const localizedName = asTranslationMap(row.localizedName);
  const localizedDescription = asTranslationMap(row.localizedDescription ?? {});
  return {
    id: row.id,
    slug: row.slug,
    localizedName,
    localizedDescription,
    name: pick(localizedName, language),
    description: pick(localizedDescription, language),
    locale: language,
    logoUrl: row.logoUrl,
    isActive: row.isActive,
    productCount: row.productCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapProductListItem(
  row: Awaited<ReturnType<typeof getAdminProductsListRaw>>['rows'][number],
): ProductListItem {
  let completeness: ProductListItem['completeness'] = 'complete';
  if (!row.categoryId) completeness = 'no-category';
  else if (!row.isActive) completeness = 'draft';
  else if (!row.hasImages) completeness = 'no-images';
  else if (!row.defaultVariantPrice || row.defaultVariantPrice === 0) completeness = 'no-price';

  return {
    id: row.id,
    sku: row.defaultVariantSku ?? '',
    localizedName: translationMapBy((locale) => row.localizedName[locale]),
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    brandId: row.brandId,
    brandName: row.brandName,
    isActive: row.isActive,
    variantCount: row.variantCount,
    defaultVariantPrice: row.defaultVariantPrice,
    totalStock: row.totalStock,
    hasImages: row.hasImages,
    completeness,
    updatedAt: row.updatedAt,
    thumbnailUrl: row.thumbnailUrl,
  };
}

export async function getAdminProductsList(
  filters: ProductListFilters = {},
  executor?: CatalogExecutor,
  getStockTotalsByVariantIds?: StockTotalsByVariantIdsPort,
): Promise<ProductListResult> {
  const result = await getAdminProductsListRaw(filters, executor, getStockTotalsByVariantIds);
  return {
    products: result.rows.map(mapProductListItem),
    total: result.total,
    page: result.page,
    pageSize: result.pageSize,
  };
}

export async function getAdminProductForEdit(
  id: number,
  executor?: CatalogExecutor,
): Promise<ProductEditData | null> {
  const data = await getAdminProductForEditRaw(id, executor);
  if (!data) return null;

  return {
    id: data.id,
    slug: data.slug,
    taxCategory: data.taxCategory,
    localizedName: data.localizedName,
    localizedDescription: data.localizedDescription,
    localizedLongDescription: data.localizedLongDescription,
    localizedContent: {
      name: data.localizedName,
      description: data.localizedDescription,
      longDescription: data.localizedLongDescription,
    },
    categoryId: data.categoryId,
    brandId: data.brandId,
    isActive: data.isActive,
    firstActivatedAt: data.firstActivatedAt,
    variants: data.variants.map((variant) => ({
      id: variant.id,
      productId: variant.productId,
      sku: variant.sku,
      variantKey: variant.variantKey,
      localizedLabel: asTranslationMap(variant.localizedLabel),
      sortOrder: variant.sortOrder,
      isDefault: variant.isDefault,
      isActive: variant.isActive,
      baseVariantId: variant.baseVariantId,
      baseUnitQuantity: variant.baseUnitQuantity,
      basePrice: Number(variant.basePrice),
      strikePrice: variant.strikePrice !== null ? Number(variant.strikePrice) : null,
      costPrice: variant.costPrice !== null ? Number(variant.costPrice) : null,
      weightGrams: variant.weightGrams,
      barcode: variant.barcode,
      firstActivatedAt: variant.firstActivatedAt,
      images: variant.images.map((img) => ({
        id: img.id,
        variantId: img.variantId,
        url: img.url,
        alt: img.alt,
        displayOrder: img.displayOrder,
      })),
      attributes: variant.attributes.map((attr) => ({
        variantId: attr.variantId,
        attributeId: attr.attributeId,
        key: attr.definition.key,
        valueText: attr.valueText,
        valueNumber: attr.valueNumber,
      })),
    })),
    tags: data.tags.map((entry) => ({
      id: entry.tag.id,
      group: entry.tag.group,
      key: entry.tag.key,
      slug: entry.tag.slug,
      icon: entry.tag.icon,
      color: entry.tag.color,
      isActive: entry.tag.isActive,
      scope: entry.tag.scope,
    })),
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

export async function checkProductSkuAvailable(
  sku: string,
  excludeVariantId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const normalized = sku.trim().toUpperCase();
  const where = excludeVariantId
    ? and(eq(productVariants.sku, normalized), ne(productVariants.id, excludeVariantId))
    : eq(productVariants.sku, normalized);
  const rows = await exec
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(where)
    .limit(1);
  return rows.length === 0;
}

export async function checkProductSlugAvailable(
  slug: string,
  excludeProductId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const where = excludeProductId
    ? and(eq(products.slug, slug), ne(products.id, excludeProductId))
    : eq(products.slug, slug);
  const rows = await exec.select({ id: products.id }).from(products).where(where).limit(1);
  return rows.length === 0;
}

export async function getAdminCategories(executor?: CatalogExecutor): Promise<AdminCategoryRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.id));
}

export async function getAdminCategoryById(
  id: number,
  executor?: CatalogExecutor,
): Promise<AdminCategoryRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(categories).where(eq(categories.id, id)).limit(1);
  return rows.at(0) ?? null;
}

export async function getAdminCategoryTree(
  executor?: CatalogExecutor,
): Promise<AdminCategoryTreeNode[]> {
  const exec = await resolveCatalogExecutor(executor);
  const [allCategories, countRows] = await Promise.all([
    exec.select().from(categories).orderBy(asc(categories.sortOrder), asc(categories.id)),
    exec
      .select({ categoryId: products.categoryId, total: count(products.id) })
      .from(products)
      .groupBy(products.categoryId),
  ]);

  const directCounts = new Map<number, number>();
  for (const row of countRows) {
    if (row.categoryId !== null) directCounts.set(row.categoryId, row.total);
  }

  const build = (parentId: number | null): AdminCategoryTreeNode[] =>
    allCategories
      .filter((c) => (c.parentId ?? null) === parentId)
      .map((c) => {
        const children = build(c.id);
        const childTotal = children.reduce((sum, child) => sum + child.productCount, 0);
        return {
          ...c,
          productCount: (directCounts.get(c.id) ?? 0) + childTotal,
          children: children.length > 0 ? children : undefined,
        };
      })
      .sort((a, b) => a.sortOrder - b.sortOrder);

  return build(null);
}

export async function getCategoryProductCount(
  categoryId: number,
  executor?: CatalogExecutor,
): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ value: count() })
    .from(products)
    .where(eq(products.categoryId, categoryId));
  return rows.at(0)?.value ?? 0;
}

export async function checkCategorySlugAvailable(
  slug: string,
  excludeId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const where = excludeId
    ? and(eq(categories.slug, slug), ne(categories.id, excludeId))
    : eq(categories.slug, slug);
  const rows = await exec.select({ id: categories.id }).from(categories).where(where).limit(1);
  return rows.length === 0;
}

export async function getAdminBrands(
  activeOnly = false,
  language: Locale = DEFAULT_LOCALE,
  executor?: CatalogExecutor,
): Promise<Brand[]> {
  const rows = await getAllBrands(executor);
  const filtered = activeOnly ? rows.filter((b) => b.isActive) : rows;
  return filtered.map((row) => mapBrandRow(row, language));
}

export async function getAdminBrandById(
  id: number,
  language: Locale = DEFAULT_LOCALE,
  executor?: CatalogExecutor,
): Promise<Brand | null> {
  const row = await getBrandById(id, executor);
  return row ? mapBrandRow(row, language) : null;
}

export async function getBrandProductCount(
  id: number,
  executor?: CatalogExecutor,
): Promise<number> {
  return countProductsByBrandId(id, executor);
}

export async function checkBrandSlugAvailable(
  slug: string,
  excludeId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const existing = await getBrandBySlug(slug, executor);
  if (!existing) return true;
  return excludeId !== undefined && existing.id === excludeId;
}

export async function getAdminCollections(
  includeInactive = true,
  executor?: CatalogExecutor,
): Promise<AdminCollectionRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  const query = exec.select().from(collections);
  if (!includeInactive) {
    return query.where(eq(collections.isActive, true)).orderBy(asc(collections.sortOrder));
  }
  return query.orderBy(asc(collections.sortOrder));
}

export async function getAdminCollectionById(
  id: number,
  executor?: CatalogExecutor,
): Promise<AdminCollectionWithTags | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(collections).where(eq(collections.id, id)).limit(1);
  const collection = rows.at(0);
  if (!collection) return null;

  const tagRows = await exec
    .select({ tag: tags })
    .from(collectionTags)
    .innerJoin(tags, eq(collectionTags.tagId, tags.id))
    .where(eq(collectionTags.collectionId, collection.id));

  return { ...collection, tags: tagRows.map((entry) => entry.tag) };
}

export async function checkCollectionSlugAvailable(
  slug: string,
  excludeId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const where = excludeId
    ? and(eq(collections.slug, slug), ne(collections.id, excludeId))
    : eq(collections.slug, slug);
  const rows = await exec.select({ id: collections.id }).from(collections).where(where).limit(1);
  return rows.length === 0;
}

export async function getAdminTags(executor?: CatalogExecutor): Promise<AdminTagRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(tags).orderBy(asc(tags.group), asc(tags.key));
}

export async function getAdminTagsGrouped(
  executor?: CatalogExecutor,
): Promise<Record<string, AdminTagRow[]>> {
  const all = await getAdminTags(executor);
  const grouped: Record<string, AdminTagRow[]> = {};
  for (const tag of all) {
    const bucket = Object.prototype.hasOwnProperty.call(grouped, tag.group)
      ? grouped[tag.group]
      : [];
    bucket.push(tag);
    grouped[tag.group] = bucket;
  }
  return grouped;
}

export async function getAdminTagById(
  id: number,
  executor?: CatalogExecutor,
): Promise<AdminTagRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(tags).where(eq(tags.id, id)).limit(1);
  return rows.at(0) ?? null;
}

export async function listDistinctTagGroups(executor?: CatalogExecutor): Promise<string[]> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.selectDistinct({ group: tags.group }).from(tags).orderBy(asc(tags.group));
  return rows.map((row) => row.group);
}

export async function getTagProductCount(
  tagId: number,
  executor?: CatalogExecutor,
): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ value: count() })
    .from(productTags)
    .where(eq(productTags.tagId, tagId));
  return rows.at(0)?.value ?? 0;
}

export async function checkTagSlugAvailable(
  slug: string,
  excludeId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const where = excludeId ? and(eq(tags.slug, slug), ne(tags.id, excludeId)) : eq(tags.slug, slug);
  const rows = await exec.select({ id: tags.id }).from(tags).where(where).limit(1);
  return rows.length === 0;
}

export async function getAdminCatalogCounts(
  executor?: CatalogExecutor,
): Promise<AdminCatalogCounts> {
  const [totalProducts, totalCategories, totalBrands] = await Promise.all([
    getProductCountRaw(executor),
    getCategoryCountRaw(executor),
    getBrandCountRaw(executor),
  ]);
  return { totalProducts, totalCategories, totalBrands };
}

export async function getCatalogHealthStats(
  executor?: CatalogExecutor,
): Promise<CatalogHealthStats> {
  return getCatalogHealthRaw(executor);
}

export async function getCategoryProductDistribution(
  limit = 6,
  executor?: CatalogExecutor,
): Promise<CategoryProductDistribution[]> {
  const results = await getCategoryDistributionRaw(limit, executor);
  const totalProducts = results.reduce((sum, result) => sum + result.productCount, 0);
  return results.map((result) => {
    const nameMap = result.localizedName || {};
    return {
      categoryId: result.categoryId,
      categoryName: nameMap.en || result.slug || 'Unknown',
      productCount: result.productCount,
      percentage: totalProducts > 0 ? Math.round((result.productCount / totalProducts) * 100) : 0,
    };
  });
}

export type {
  AdminCatalogCounts,
  AdminCategoryRow,
  AdminCategoryTreeNode,
  AdminCollectionRow,
  AdminCollectionWithTags,
  AdminTagRow,
} from './types';
