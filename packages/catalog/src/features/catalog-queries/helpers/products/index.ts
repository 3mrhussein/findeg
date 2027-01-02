import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  inArray,
  lte,
  ne,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  attributeOptions,
  attributes as attributeTable,
  brands,
  categories,
  categoryAttributes,
  products,
  productTags,
  productVariants,
  tags,
  variantAttributes,
} from '@findeg/db/schema/catalog';
import type { ID, TranslationMap } from '@findeg/db/types';
import { resolveCatalogExecutor, type CatalogExecutor } from '../../../../helpers/database';
import type { AttributeFilter } from '../../../catalog-i-attribute-repository/types';

export type ProductRow = typeof products.$inferSelect;
export type VariantRow = typeof productVariants.$inferSelect;
export type BrandRow = typeof brands.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type TagRow = typeof tags.$inferSelect;

export interface ProductAttributeValueRow {
  attributeId: number;
  key: string;
  valueText?: string;
}

export type AvailableBaseUnitsMap = ReadonlyMap<number, number> | Readonly<Record<string, number>>;

export interface VariantPackRef {
  readonly id: number;
  readonly productId: number;
  readonly baseVariantId: number | null;
  readonly baseUnitQuantity: number;
}

export interface CategoryFilterableAttributeOption {
  readonly id: number;
  readonly key: string;
  readonly localizedLabel: (typeof attributeTable.$inferSelect)['localizedLabel'];
  readonly sortOrder: number;
}

export interface CategoryFilterableAttribute {
  readonly id: number;
  readonly key: string;
  readonly dataType: string;
  readonly unit: string | null;
  readonly localizedLabel: (typeof attributeTable.$inferSelect)['localizedLabel'];
  readonly sortOrder: number;
  readonly options: CategoryFilterableAttributeOption[];
}

export type ProductListingSort = 'newest' | 'price_asc' | 'price_desc';

export interface ProductFiltersInput {
  isActive?: boolean;
  categoryId?: ID;
  brandId?: ID;
  brandIds?: ID[];
  minPrice?: number;
  maxPrice?: number;
  inStockOnly?: boolean;
  /** Available base units keyed by base variant ID, supplied by `@findeg/inventory` at the app seam. */
  availableBaseByVariantId?: AvailableBaseUnitsMap;
  attributeFilters?: AttributeFilter[];
  offset?: number;
  limit?: number;
  sort?: ProductListingSort;
}

function readAvailableBaseUnits(map: AvailableBaseUnitsMap, baseVariantId: number): number {
  if (map instanceof Map) {
    const value: unknown = map.get(baseVariantId);
    return typeof value === 'number' ? value : 0;
  }
  const record = map as Readonly<Record<string, number>>;
  return record[String(baseVariantId)] ?? 0;
}

/**
 * Pack-aware availability check: a variant is in stock iff `floor(availableBase / baseUnitQuantity) > 0`.
 */
export function isVariantInStockForBase(
  variant: Pick<VariantPackRef, 'id' | 'baseVariantId' | 'baseUnitQuantity'>,
  availableBaseByVariantId: AvailableBaseUnitsMap,
): boolean {
  const baseId = variant.baseVariantId ?? variant.id;
  const units = Math.max(1, variant.baseUnitQuantity);
  const available = readAvailableBaseUnits(availableBaseByVariantId, baseId);
  return Math.floor(available / units) > 0;
}

/**
 * Returns IDs of active variants with at least 1 sellable unit/pack available.
 */
export function resolveInStockVariantIdsForMap(
  variants: readonly Pick<VariantPackRef, 'id' | 'baseVariantId' | 'baseUnitQuantity'>[],
  availableBaseByVariantId: AvailableBaseUnitsMap,
): number[] {
  const result: number[] = [];
  for (const variant of variants) {
    if (isVariantInStockForBase(variant, availableBaseByVariantId)) {
      result.push(variant.id);
    }
  }
  return result;
}

/**
 * Returns distinct product IDs having at least one active variant with `floor(availableBase / baseUnitQuantity) > 0`.
 */
export function resolveInStockProductIdsForMap(
  variants: readonly VariantPackRef[],
  availableBaseByVariantId: AvailableBaseUnitsMap,
): number[] {
  const productIds = new Set<number>();
  for (const variant of variants) {
    if (isVariantInStockForBase(variant, availableBaseByVariantId)) {
      productIds.add(variant.productId);
    }
  }
  return [...productIds];
}

export interface CreateProductInput {
  slug?: string;
  isActive?: boolean;
  categoryId?: number;
  brandId?: number;
  localizedName: TranslationMap;
  localizedDescription: TranslationMap;
  localizedLongDescription: TranslationMap;
}

export interface UpdateProductInput {
  isActive?: boolean;
  categoryId?: number | null;
  brandId?: number | null;
  slug?: string;
  localizedName?: TranslationMap;
  localizedDescription?: TranslationMap;
  localizedLongDescription?: TranslationMap;
}

export async function getById(id: number, executor?: CatalogExecutor): Promise<ProductRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(products).where(eq(products.id, id)).limit(1);
  return rows.at(0) ?? null;
}

export async function getBySlug(
  slug: string,
  executor?: CatalogExecutor,
): Promise<ProductRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.select().from(products).where(eq(products.slug, slug)).limit(1);
  return rows.at(0) ?? null;
}

export async function getAll(executor?: CatalogExecutor): Promise<ProductRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(products).orderBy(asc(products.id));
}

export async function getFeatured(
  limit: number = 10,
  executor?: CatalogExecutor,
): Promise<ProductRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select()
    .from(products)
    .where(eq(products.isActive, true))
    .orderBy(desc(products.createdAt))
    .limit(limit);
}

export async function search(
  query: string,
  language: string = 'en',
  executor?: CatalogExecutor,
): Promise<ProductRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select()
    .from(products)
    .where(
      and(
        eq(products.isActive, true),
        sql`${products.localizedName}->>${language} ilike ${`%${query}%`}`,
      ),
    )
    .limit(20);
}

export async function getByCategory(
  categoryId: number,
  executor?: CatalogExecutor,
): Promise<ProductRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(products).where(eq(products.categoryId, categoryId)).limit(50);
}

export async function getByBrand(
  brandId: number,
  executor?: CatalogExecutor,
): Promise<ProductRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(products).where(eq(products.brandId, brandId)).limit(50);
}

/**
 * Selects the listing price from each product's default variant (flagged `is_default`,
 * else first by `sort_order`, then `id`) using a typed `DISTINCT ON` subquery.
 */
function buildDefaultVariantPriceSubquery(exec: CatalogExecutor) {
  return exec
    .selectDistinctOn([productVariants.productId], {
      productId: productVariants.productId,
      basePrice: productVariants.basePrice,
    })
    .from(productVariants)
    .orderBy(
      productVariants.productId,
      desc(productVariants.isDefault),
      asc(productVariants.sortOrder),
      asc(productVariants.id),
    )
    .as('default_variant');
}

function listingOrder(
  sort: ProductListingSort = 'newest',
  defaultPriceCol:
    | SQL
    | typeof productVariants.basePrice
    | ReturnType<typeof buildDefaultVariantPriceSubquery>['basePrice'],
): SQL[] {
  switch (sort) {
    case 'price_asc':
      return [sql`${defaultPriceCol} asc nulls last`, asc(products.id)];
    case 'price_desc':
      return [sql`${defaultPriceCol} desc nulls last`, desc(products.id)];
    case 'newest':
    default:
      return [desc(products.createdAt), desc(products.id)];
  }
}

export async function getFiltered(
  filters: ProductFiltersInput,
  executor?: CatalogExecutor,
): Promise<{ products: ProductRow[]; total: number }> {
  const exec = await resolveCatalogExecutor(executor);
  const defaultVariant = buildDefaultVariantPriceSubquery(exec);

  const conditions: SQL[] = [];
  if (filters.isActive !== undefined) {
    conditions.push(eq(products.isActive, filters.isActive));
  }
  if (filters.categoryId !== undefined) {
    conditions.push(eq(products.categoryId, filters.categoryId));
  }
  if (filters.brandId !== undefined) {
    conditions.push(eq(products.brandId, filters.brandId));
  }
  if (filters.brandIds && filters.brandIds.length > 0) {
    conditions.push(inArray(products.brandId, filters.brandIds.map(Number)));
  }
  if (filters.minPrice !== undefined) {
    conditions.push(gte(defaultVariant.basePrice, String(filters.minPrice)));
  }
  if (filters.maxPrice !== undefined) {
    conditions.push(lte(defaultVariant.basePrice, String(filters.maxPrice)));
  }
  if (filters.inStockOnly) {
    if (!filters.availableBaseByVariantId) {
      return { products: [], total: 0 };
    }
    const activeVariants = await exec
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        baseVariantId: productVariants.baseVariantId,
        baseUnitQuantity: productVariants.baseUnitQuantity,
      })
      .from(productVariants)
      .where(eq(productVariants.isActive, true));
    const inStockProductIds = resolveInStockProductIdsForMap(
      activeVariants,
      filters.availableBaseByVariantId,
    );
    if (inStockProductIds.length === 0) {
      return { products: [], total: 0 };
    }
    conditions.push(inArray(products.id, inStockProductIds));
  }
  if (filters.attributeFilters && filters.attributeFilters.length > 0) {
    for (const attrFilter of filters.attributeFilters) {
      const values = Array.isArray(attrFilter.value)
        ? attrFilter.value.map(String)
        : [String(attrFilter.value)];
      if (values.length === 0) continue;
      conditions.push(
        exists(
          exec
            .select({ one: sql<number>`1` })
            .from(variantAttributes)
            .innerJoin(productVariants, eq(productVariants.id, variantAttributes.variantId))
            .innerJoin(attributeTable, eq(attributeTable.id, variantAttributes.attributeId))
            .where(
              and(
                eq(productVariants.productId, products.id),
                eq(productVariants.isActive, true),
                eq(attributeTable.key, attrFilter.attributeKey),
                inArray(variantAttributes.valueText, values),
              ),
            ),
        ),
      );
    }
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const countRows = await exec
    .select({ count: count() })
    .from(products)
    .leftJoin(defaultVariant, eq(defaultVariant.productId, products.id))
    .where(where);
  const totalCount = countRows.at(0)?.count ?? 0;

  if (totalCount === 0) {
    return { products: [], total: 0 };
  }

  const rows = await exec
    .select({ product: products })
    .from(products)
    .leftJoin(defaultVariant, eq(defaultVariant.productId, products.id))
    .where(where)
    .orderBy(...listingOrder(filters.sort, defaultVariant.basePrice))
    .offset(filters.offset ?? 0)
    .limit(filters.limit ?? 20);

  return {
    products: rows.map((row) => row.product),
    total: totalCount,
  };
}

/** Batch-loads products by ID. Missing IDs are omitted. */
export async function getByIds(ids: number[], executor?: CatalogExecutor): Promise<ProductRow[]> {
  if (ids.length === 0) return [];
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(products).where(inArray(products.id, ids));
}

export async function countProducts(
  filters?: ProductFiltersInput,
  executor?: CatalogExecutor,
): Promise<number> {
  const exec = await resolveCatalogExecutor(executor);
  const conditions: SQL[] = [];
  if (filters?.isActive !== undefined) {
    conditions.push(eq(products.isActive, filters.isActive));
  }
  if (filters?.categoryId !== undefined) {
    conditions.push(eq(products.categoryId, filters.categoryId));
  }
  if (filters?.brandId !== undefined) {
    conditions.push(eq(products.brandId, filters.brandId));
  }

  const rows = await exec
    .select({ value: count() })
    .from(products)
    .where(conditions.length > 0 ? and(...conditions) : undefined);
  return rows.at(0)?.value ?? 0;
}

export async function getPriceBounds(
  categoryId?: number,
  executor?: CatalogExecutor,
): Promise<{ minPrice: number; maxPrice: number }> {
  const exec = await resolveCatalogExecutor(executor);
  const conditions: SQL[] = [eq(products.isActive, true), eq(productVariants.isActive, true)];
  if (categoryId !== undefined) {
    conditions.push(eq(products.categoryId, categoryId));
  }
  const rows = await exec
    .select({
      minPrice: sql<string>`min(${productVariants.basePrice})`,
      maxPrice: sql<string>`max(${productVariants.basePrice})`,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(...conditions));

  const result = rows.at(0);
  const min = result?.minPrice ? Math.floor(Number(result.minPrice)) : 0;
  const max = result?.maxPrice ? Math.ceil(Number(result.maxPrice)) : 1000;
  return { minPrice: min, maxPrice: max };
}

export async function getProductsByTagIds(
  tagIds: number[],
  executor?: CatalogExecutor,
): Promise<ProductRow[]> {
  if (tagIds.length === 0) return [];
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .selectDistinct({ product: products })
    .from(productTags)
    .innerJoin(products, eq(products.id, productTags.productId))
    .where(and(eq(products.isActive, true), inArray(productTags.tagId, tagIds)));

  return results.map((r) => r.product);
}

export async function getLowStockProducts(
  _threshold?: number,
  executor?: CatalogExecutor,
): Promise<ProductRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec.select().from(products).limit(5);
}

export async function checkSlugAvailable(
  slug: string,
  excludeId?: number,
  executor?: CatalogExecutor,
): Promise<boolean> {
  const exec = await resolveCatalogExecutor(executor);
  const condition = excludeId
    ? and(eq(products.slug, slug), ne(products.id, excludeId))
    : eq(products.slug, slug);
  const rows = await exec.select({ id: products.id }).from(products).where(condition).limit(1);
  return rows.length === 0;
}

export async function getVariantsByProductIds(
  productIds: number[],
  executor?: CatalogExecutor,
): Promise<Partial<Record<number, VariantRow[]>>> {
  if (productIds.length === 0) return {};
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select()
    .from(productVariants)
    .where(inArray(productVariants.productId, productIds))
    .orderBy(
      desc(productVariants.isDefault),
      asc(productVariants.sortOrder),
      asc(productVariants.id),
    );

  const map: Partial<Record<number, VariantRow[]>> = {};
  for (const row of rows) {
    const pid = row.productId;
    const bucket = map[pid] ?? [];
    bucket.push(row);
    map[pid] = bucket;
  }
  return map;
}

/** Batch-loads variants by ID, ordered by sort order. */
export async function getVariantsByIds(
  variantIds: number[],
  executor?: CatalogExecutor,
): Promise<VariantRow[]> {
  if (variantIds.length === 0) return [];
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select()
    .from(productVariants)
    .where(inArray(productVariants.id, variantIds))
    .orderBy(asc(productVariants.sortOrder));
}

export async function getProductTags(
  productId: number,
  executor?: CatalogExecutor,
): Promise<TagRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({ tag: tags })
    .from(productTags)
    .innerJoin(tags, eq(tags.id, productTags.tagId))
    .where(eq(productTags.productId, productId));
  return results.map((r) => r.tag);
}

export async function getProductTagsByProductIds(
  productIds: number[],
  executor?: CatalogExecutor,
): Promise<Partial<Record<number, TagRow[]>>> {
  if (productIds.length === 0) return {};
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({ productId: productTags.productId, tag: tags })
    .from(productTags)
    .innerJoin(tags, eq(tags.id, productTags.tagId))
    .where(inArray(productTags.productId, productIds));

  const map: Partial<Record<number, TagRow[]>> = {};
  for (const r of results) {
    const bucket = map[r.productId] ?? [];
    bucket.push(r.tag);
    map[r.productId] = bucket;
  }
  return map;
}

export async function getProductsByTag(
  tagId: number,
  executor?: CatalogExecutor,
): Promise<ProductRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({ product: products })
    .from(productTags)
    .innerJoin(products, eq(products.id, productTags.productId))
    .where(eq(productTags.tagId, tagId));
  return results.map((r) => r.product);
}

export async function getProductAttributes(
  productId: number,
  executor?: CatalogExecutor,
): Promise<ProductAttributeValueRow[]> {
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({
      attributeId: attributeTable.id,
      key: attributeTable.key,
      valueText: variantAttributes.valueText,
    })
    .from(variantAttributes)
    .innerJoin(attributeTable, eq(attributeTable.id, variantAttributes.attributeId))
    .innerJoin(productVariants, eq(productVariants.id, variantAttributes.variantId))
    .where(eq(productVariants.productId, productId));

  return results.map((r) => ({
    attributeId: r.attributeId,
    key: r.key,
    valueText: r.valueText || undefined,
  }));
}

export async function getProductAttributesByProductIds(
  productIds: number[],
  executor?: CatalogExecutor,
): Promise<Partial<Record<number, ProductAttributeValueRow[]>>> {
  if (productIds.length === 0) return {};
  const exec = await resolveCatalogExecutor(executor);
  const results = await exec
    .select({
      productId: productVariants.productId,
      attributeId: attributeTable.id,
      key: attributeTable.key,
      valueText: variantAttributes.valueText,
    })
    .from(variantAttributes)
    .innerJoin(attributeTable, eq(attributeTable.id, variantAttributes.attributeId))
    .innerJoin(productVariants, eq(productVariants.id, variantAttributes.variantId))
    .where(inArray(productVariants.productId, productIds));

  const map: Partial<Record<number, ProductAttributeValueRow[]>> = {};
  for (const r of results) {
    const bucket = map[r.productId] ?? [];
    bucket.push({
      attributeId: r.attributeId,
      key: r.key,
      valueText: r.valueText || undefined,
    });
    map[r.productId] = bucket;
  }
  return map;
}

export async function getByIdWithBrand(
  id: number,
  executor?: CatalogExecutor,
): Promise<{ product: ProductRow; brand: BrandRow | null } | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ product: products, brand: brands })
    .from(products)
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(eq(products.id, id))
    .limit(1);
  return rows.at(0) ?? null;
}

export async function getByIdWithBrandAndCategory(
  id: number,
  executor?: CatalogExecutor,
): Promise<{ product: ProductRow; brand: BrandRow | null; category: CategoryRow | null } | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({ product: products, brand: brands, category: categories })
    .from(products)
    .leftJoin(brands, eq(brands.id, products.brandId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(eq(products.id, id))
    .limit(1);
  return rows.at(0) ?? null;
}

export async function getByIdsWithBrandAndCategory(
  ids: number[],
  executor?: CatalogExecutor,
): Promise<{ product: ProductRow; brand: BrandRow | null; category: CategoryRow | null }[]> {
  if (ids.length === 0) return [];
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select({ product: products, brand: brands, category: categories })
    .from(products)
    .leftJoin(brands, eq(brands.id, products.brandId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .where(inArray(products.id, ids));
}

export async function getAllWithBrandAndCategory(
  executor?: CatalogExecutor,
): Promise<{ product: ProductRow; brand: BrandRow | null; category: CategoryRow | null }[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select({ product: products, brand: brands, category: categories })
    .from(products)
    .leftJoin(brands, eq(brands.id, products.brandId))
    .leftJoin(categories, eq(categories.id, products.categoryId))
    .orderBy(asc(products.id));
}

export async function create(
  input: CreateProductInput,
  executor?: CatalogExecutor,
): Promise<ProductRow> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec.insert(products).values(input).returning();
  const row = rows.at(0);
  if (!row) throw new Error('Failed to create product');
  return row;
}

export async function update(
  id: number,
  input: UpdateProductInput,
  executor?: CatalogExecutor,
): Promise<ProductRow | null> {
  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .update(products)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(products.id, id))
    .returning();
  return rows.at(0) ?? null;
}

/**
 * Lists all active variant pack references so callers can resolve base-variant IDs
 * and apply pack-aware stock checks (`floor(availableBase / baseUnitQuantity) > 0`).
 */
export async function listActiveVariantPackRefs(
  executor?: CatalogExecutor,
): Promise<VariantPackRef[]> {
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select({
      id: productVariants.id,
      productId: productVariants.productId,
      baseVariantId: productVariants.baseVariantId,
      baseUnitQuantity: productVariants.baseUnitQuantity,
    })
    .from(productVariants)
    .where(eq(productVariants.isActive, true));
}

/**
 * Returns filterable active attribute definitions for a category, inheriting
 * definitions bound to any ancestor category along `categories.path`.
 */
export async function getFilterableAttributesForCategory(
  categoryId: number,
  executor?: CatalogExecutor,
): Promise<CategoryFilterableAttribute[]> {
  const exec = await resolveCatalogExecutor(executor);
  const catRows = await exec
    .select({ id: categories.id, path: categories.path })
    .from(categories)
    .where(eq(categories.id, categoryId))
    .limit(1);
  const category = catRows.at(0);
  if (!category) return [];

  const ancestorIds = category.path
    .split('/')
    .map((part) => Number(part))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!ancestorIds.includes(category.id)) {
    ancestorIds.push(category.id);
  }

  const boundRows = await exec
    .select({
      id: attributeTable.id,
      key: attributeTable.key,
      dataType: attributeTable.dataType,
      unit: attributeTable.unit,
      localizedLabel: attributeTable.localizedLabel,
      sortOrder: attributeTable.sortOrder,
    })
    .from(categoryAttributes)
    .innerJoin(attributeTable, eq(attributeTable.id, categoryAttributes.attributeId))
    .where(
      and(
        inArray(categoryAttributes.categoryId, ancestorIds),
        eq(attributeTable.isFilterable, true),
        eq(attributeTable.isActive, true),
      ),
    )
    .orderBy(asc(attributeTable.sortOrder), asc(attributeTable.id));

  const seen = new Set<number>();
  const uniqueAttrs = boundRows.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });

  if (uniqueAttrs.length === 0) return [];

  const enumIds = uniqueAttrs.filter((a) => a.dataType === 'enum').map((a) => a.id);
  const optionsByAttr = new Map<number, CategoryFilterableAttributeOption[]>();
  if (enumIds.length > 0) {
    const optRows = await exec
      .select({
        id: attributeOptions.id,
        attributeId: attributeOptions.attributeId,
        key: attributeOptions.key,
        localizedLabel: attributeOptions.localizedLabel,
        sortOrder: attributeOptions.sortOrder,
      })
      .from(attributeOptions)
      .where(
        and(inArray(attributeOptions.attributeId, enumIds), eq(attributeOptions.isActive, true)),
      )
      .orderBy(asc(attributeOptions.sortOrder), asc(attributeOptions.id));
    for (const opt of optRows) {
      const list = optionsByAttr.get(opt.attributeId) ?? [];
      list.push({
        id: opt.id,
        key: opt.key,
        localizedLabel: opt.localizedLabel,
        sortOrder: opt.sortOrder,
      });
      optionsByAttr.set(opt.attributeId, list);
    }
  }

  return uniqueAttrs.map((attr) => ({
    ...attr,
    options: optionsByAttr.get(attr.id) ?? [],
  }));
}
