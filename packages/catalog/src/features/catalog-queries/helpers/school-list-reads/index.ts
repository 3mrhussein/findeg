import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  attributes,
  brands,
  products,
  productVariants,
  variantAttributes,
} from '@findeg/db/schema/catalog';
import {
  resolveCatalogExecutor,
  type CatalogExecutor,
  type CatalogTransaction,
} from '../../../../helpers/database';

export interface VariantCandidateRow {
  variantId: number;
  categoryId: number | null;
  attributes: Record<string, string>;
  baseUnitQuantity: number;
}

export interface VariantCandidateFilter {
  categoryId?: number;
  variantIds?: number[];
}

export interface AttributeValues {
  attributeKey: string;
  values: string[];
}

export interface LockedVariantShareRow {
  variantId: number;
  productId: number;
  sku: string;
  localizedName: typeof products.$inferSelect.localizedName;
  variantActive: boolean;
  productActive: boolean;
}

export interface VariantDisplayDetail {
  variantId: number;
  productId: number;
  sku: string;
  price: string;
  baseUnitQuantity: number;
  productName: typeof products.$inferSelect.localizedName;
  variantLabel: typeof productVariants.$inferSelect.localizedLabel;
  brandName: typeof brands.$inferSelect.localizedName | null;
}

export interface StockUnitMapping {
  stockVariantId: number;
  unitsPerItem: number;
}

function toStringArray(value: unknown): string[] | null {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : null;
}

/**
 * Active variants of active products with their category and attribute key/value map.
 * Used by `@findeg/school-lists` eligibility matching without cross-schema JOINs.
 */
export async function findVariantCandidatesForCategory(
  filter: VariantCandidateFilter = {},
  executor?: CatalogExecutor,
): Promise<VariantCandidateRow[]> {
  if (filter.variantIds?.length === 0) return [];
  const exec = await resolveCatalogExecutor(executor);

  const rows = await exec
    .select({
      variantId: productVariants.id,
      categoryId: products.categoryId,
      baseUnitQuantity: productVariants.baseUnitQuantity,
      attributeKey: attributes.key,
      value: variantAttributes.valueText,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .leftJoin(variantAttributes, eq(variantAttributes.variantId, productVariants.id))
    .leftJoin(attributes, eq(attributes.id, variantAttributes.attributeId))
    .where(
      and(
        eq(productVariants.isActive, true),
        eq(products.isActive, true),
        filter.categoryId === undefined ? undefined : eq(products.categoryId, filter.categoryId),
        filter.variantIds ? inArray(productVariants.id, filter.variantIds) : undefined,
      ),
    )
    .orderBy(asc(productVariants.id));

  const byVariant = new Map<
    number,
    { categoryId: number | null; baseUnitQuantity: number; entries: [string, string][] }
  >();
  for (const row of rows) {
    let candidate = byVariant.get(row.variantId);
    if (!candidate) {
      candidate = {
        categoryId: row.categoryId,
        baseUnitQuantity: row.baseUnitQuantity,
        entries: [],
      };
      byVariant.set(row.variantId, candidate);
    }
    if (row.attributeKey !== null && row.value !== null) {
      candidate.entries.push([row.attributeKey, row.value]);
    }
  }
  return [...byVariant.entries()].map(([variantId, { categoryId, baseUnitQuantity, entries }]) => ({
    variantId,
    categoryId,
    baseUnitQuantity,
    attributes: Object.fromEntries(entries),
  }));
}

/**
 * Distinct values offered per active attribute for a category. Enumerated attribute values
 * take precedence over values currently assigned to active variants.
 */
export async function listAttributeValuesForCategory(
  categoryId: number,
  executor?: CatalogExecutor,
): Promise<AttributeValues[]> {
  const exec = await resolveCatalogExecutor(executor);
  const inUse = await exec
    .selectDistinct({
      attributeKey: attributes.key,
      enumValues: attributes.enumValues,
      value: variantAttributes.valueText,
    })
    .from(variantAttributes)
    .innerJoin(attributes, eq(attributes.id, variantAttributes.attributeId))
    .innerJoin(productVariants, eq(productVariants.id, variantAttributes.variantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      and(
        eq(products.categoryId, categoryId),
        eq(products.isActive, true),
        eq(productVariants.isActive, true),
        eq(attributes.isActive, true),
      ),
    );

  const byKey = new Map<string, { enumValues: string[] | null; used: Set<string> }>();
  for (const row of inUse) {
    let entry = byKey.get(row.attributeKey);
    if (!entry) {
      entry = { enumValues: toStringArray(row.enumValues), used: new Set() };
      byKey.set(row.attributeKey, entry);
    }
    if (row.value !== null) entry.used.add(row.value);
  }

  return [...byKey.entries()]
    .map(([attributeKey, { enumValues, used }]) => ({
      attributeKey,
      values: [...new Set(enumValues ?? used)].sort(),
    }))
    .filter((entry) => entry.values.length > 0)
    .sort((a, b) => a.attributeKey.localeCompare(b.attributeKey));
}

/**
 * Acquires `FOR SHARE` locks on variants and their parent products for school-list publishing.
 */
export async function lockVariantsForShare(
  tx: CatalogTransaction,
  variantIds: number[],
): Promise<LockedVariantShareRow[]> {
  if (variantIds.length === 0) return [];
  return tx
    .select({
      variantId: productVariants.id,
      productId: products.id,
      sku: productVariants.sku,
      localizedName: products.localizedName,
      variantActive: productVariants.isActive,
      productActive: products.isActive,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(inArray(productVariants.id, variantIds))
    .orderBy(asc(productVariants.id))
    .for('share');
}

/**
 * Display facts for a batch of variant IDs regardless of active status.
 */
export async function getVariantDisplayDetails(
  variantIds: number[],
  executor?: CatalogExecutor,
): Promise<VariantDisplayDetail[]> {
  if (variantIds.length === 0) return [];
  const exec = await resolveCatalogExecutor(executor);
  return exec
    .select({
      variantId: productVariants.id,
      productId: productVariants.productId,
      sku: productVariants.sku,
      price: productVariants.basePrice,
      baseUnitQuantity: productVariants.baseUnitQuantity,
      productName: products.localizedName,
      variantLabel: productVariants.localizedLabel,
      brandName: brands.localizedName,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(inArray(productVariants.id, variantIds));
}

/**
 * Resolves each variant ID to its stock-holding base variant and base-unit multiplier.
 * Base variants map to `{ stockVariantId: id, unitsPerItem: 1 }`;
 * packs map to `{ stockVariantId: baseVariantId, unitsPerItem: baseUnitQuantity }`.
 */
export async function stockUnits(
  variantIds: readonly number[],
  executor?: CatalogExecutor,
): Promise<Map<number, StockUnitMapping>> {
  const uniqueIds = [...new Set(variantIds)];
  if (uniqueIds.length === 0) return new Map();

  const exec = await resolveCatalogExecutor(executor);
  const rows = await exec
    .select({
      id: productVariants.id,
      baseVariantId: productVariants.baseVariantId,
      baseUnitQuantity: productVariants.baseUnitQuantity,
    })
    .from(productVariants)
    .where(inArray(productVariants.id, uniqueIds));

  const map = new Map<number, StockUnitMapping>();
  for (const row of rows) {
    map.set(row.id, {
      stockVariantId: row.baseVariantId ?? row.id,
      unitsPerItem: row.baseVariantId !== null ? row.baseUnitQuantity : 1,
    });
  }
  return map;
}
