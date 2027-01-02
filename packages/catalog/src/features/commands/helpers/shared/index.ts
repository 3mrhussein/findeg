import { eq, inArray } from 'drizzle-orm';
import {
  attributes as attributeTable,
  brands,
  categories,
  productVariants,
  variantAttributes,
  variantImages,
} from '@findeg/db/schema/catalog';
import {
  canActivateProduct,
  checkCompareAtPrice,
  DomainError as BusinessDomainError,
  moneyFromDecimal,
  sku as domainSku,
  validatePackLink,
  type PackLinkVariantRef,
  type ProductActivationVariantInput,
} from '@findeg/domain';
import { assertInvariant, DomainError, err, ok, type Result } from '@findeg/domain-errors';
import type { CatalogTransaction } from '../../../../helpers/database';
import type { ImageInput, VariantAttributeInput } from '../../../catalog-variant-input';
import { CATALOG_ERROR_CODES, VARIANT_HAS_INVENTORY_HISTORY_CODE } from '../../constants';
import type { CatalogErrorCode, ProductCommandOptions } from '../../types';

export type VariantRow = typeof productVariants.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type BrandRow = typeof brands.$inferSelect;

export interface SkuPriceRow {
  readonly sku?: string;
  readonly basePrice?: number;
  readonly strikePrice?: number | null;
}

export function commandNow(now?: Date): Date {
  return now ?? new Date();
}

export function hasStockHistoryForVariant(
  variantId: number,
  options?: ProductCommandOptions,
): boolean {
  if (options?.hasStockHistory === true) return true;
  const setOrList = options?.variantIdsWithStockHistory;
  if (!setOrList) return false;
  if (setOrList instanceof Set) return setOrList.has(variantId);
  return Array.isArray(setOrList) && setOrList.includes(variantId);
}

export function extractStockHistoryVariantIds(error: unknown): number[] | null {
  if (!(error instanceof DomainError) || error.code !== VARIANT_HAS_INVENTORY_HISTORY_CODE) {
    return null;
  }
  const metadata = error.metadata;
  const rawIds = metadata && Array.isArray(metadata.variantIds) ? metadata.variantIds : [];
  return rawIds.filter((id): id is number => typeof id === 'number');
}

export function normalizeSku(raw: string): string {
  return raw.toUpperCase();
}

export function validateSkuAndPriceRows(
  rows: readonly SkuPriceRow[],
): Result<void, CatalogErrorCode> {
  try {
    for (const row of rows) {
      if (row.sku !== undefined) domainSku(row.sku);
      if (row.basePrice === undefined) continue;
      checkCompareAtPrice(
        moneyFromDecimal(row.basePrice.toFixed(2)),
        row.strikePrice != null ? moneyFromDecimal(row.strikePrice.toFixed(2)) : null,
      );
    }
    return ok(undefined);
  } catch (error) {
    assertInvariant(
      error instanceof BusinessDomainError,
      error instanceof Error ? error.message : 'Unexpected catalogue rule error',
    );
    return err(CATALOG_ERROR_CODES.VALIDATION_FAILED, {
      reason: error.code,
      message: error.message,
    });
  }
}

export function validatePricePair(
  basePrice: string,
  strikePrice: string | null,
): Result<void, CatalogErrorCode> {
  try {
    checkCompareAtPrice(
      moneyFromDecimal(basePrice),
      strikePrice === null ? null : moneyFromDecimal(strikePrice),
    );
    return ok(undefined);
  } catch (error) {
    assertInvariant(
      error instanceof BusinessDomainError,
      error instanceof Error ? error.message : 'Unexpected compare-at price error',
    );
    return err(CATALOG_ERROR_CODES.VALIDATION_FAILED, {
      reason: error.code,
      message: error.message,
    });
  }
}

export async function ensureCategoryExists(
  tx: CatalogTransaction,
  categoryId?: number | null,
): Promise<Result<CategoryRow | null, CatalogErrorCode>> {
  if (categoryId == null) return ok(null);
  const rows = await tx.select().from(categories).where(eq(categories.id, categoryId)).limit(1);
  const category = rows.at(0);
  if (!category) {
    return err(CATALOG_ERROR_CODES.CATEGORY_NOT_FOUND, { categoryId });
  }
  return ok(category);
}

export async function ensureBrandExists(
  tx: CatalogTransaction,
  brandId?: number | null,
): Promise<Result<BrandRow | null, CatalogErrorCode>> {
  if (brandId == null) return ok(null);
  const rows = await tx.select().from(brands).where(eq(brands.id, brandId)).limit(1);
  const brand = rows.at(0);
  if (!brand) {
    return err(CATALOG_ERROR_CODES.BRAND_NOT_FOUND, { brandId });
  }
  return ok(brand);
}

export async function validatePackRefs(
  tx: CatalogTransaction,
  productId: number,
  candidates: readonly PackLinkVariantRef[],
  allProductVariants: readonly PackLinkVariantRef[],
): Promise<Result<void, CatalogErrorCode>> {
  const byId = new Map<number, PackLinkVariantRef>(allProductVariants.map((row) => [row.id, row]));
  const missingBaseIds = [
    ...new Set(
      candidates
        .map((c) => c.baseVariantId)
        .filter((id): id is number => id !== null && !byId.has(id)),
    ),
  ];

  if (missingBaseIds.length > 0) {
    const foreignRows = await tx
      .select({
        id: productVariants.id,
        productId: productVariants.productId,
        baseVariantId: productVariants.baseVariantId,
        baseUnitQuantity: productVariants.baseUnitQuantity,
      })
      .from(productVariants)
      .where(inArray(productVariants.id, missingBaseIds));
    for (const row of foreignRows) {
      byId.set(row.id, row);
    }
  }

  for (const candidate of candidates) {
    const baseRef =
      candidate.baseVariantId === null ? null : (byId.get(candidate.baseVariantId) ?? null);
    const result = validatePackLink(candidate, baseRef);
    if (!result.ok) {
      return err(CATALOG_ERROR_CODES.PACK_LINK_INVALID, {
        code: result.code,
        message: result.message,
        productId,
        variantId: candidate.id,
      });
    }
  }

  return ok(undefined);
}

export function checkProductActivation(input: {
  readonly productId?: number;
  readonly slug?: string | null;
  readonly taxCategory?: string | null;
  readonly localizedName: { en?: string | null; ar?: string | null };
  readonly localizedDescription: { en?: string | null; ar?: string | null };
  readonly localizedLongDescription?: { en?: string | null; ar?: string | null } | null;
  readonly categoryIsActive: boolean | null;
  readonly variants: readonly ProductActivationVariantInput[];
}): Result<void, CatalogErrorCode> {
  const gate = canActivateProduct({
    slug: input.slug,
    taxCategory: input.taxCategory,
    localizedName: input.localizedName,
    localizedDescription: input.localizedDescription,
    localizedLongDescription: input.localizedLongDescription,
    categoryStatus:
      input.categoryIsActive === null ? null : input.categoryIsActive ? 'active' : 'inactive',
    variants: input.variants,
  });
  if (!gate.ok) {
    return err(CATALOG_ERROR_CODES.ACTIVATION_BLOCKED, {
      ...(input.productId !== undefined ? { productId: input.productId } : {}),
      missing: gate.missing,
    });
  }
  return ok(undefined);
}

export async function insertVariantImagesInTx(
  tx: CatalogTransaction,
  variantId: number,
  images: readonly ImageInput[],
): Promise<void> {
  if (images.length === 0) return;
  await tx.insert(variantImages).values(
    images.map((image) => ({
      variantId,
      url: image.url,
      alt: image.alt ?? null,
      displayOrder: image.displayOrder,
    })),
  );
}

export async function insertVariantAttributesInTx(
  tx: CatalogTransaction,
  variantId: number,
  attrs: readonly VariantAttributeInput[],
): Promise<Result<void, CatalogErrorCode>> {
  for (const attribute of attrs) {
    const defRows = await tx
      .select({ id: attributeTable.id, dataType: attributeTable.dataType })
      .from(attributeTable)
      .where(eq(attributeTable.key, attribute.attributeKey))
      .limit(1);
    const definition = defRows.at(0);
    if (!definition) continue;

    let valueNumber: string | null = null;
    if (definition.dataType === 'number') {
      const trimmed = attribute.value.trim();
      const parsed = Number(trimmed);
      if (trimmed === '' || !Number.isFinite(parsed)) {
        return err(CATALOG_ERROR_CODES.VALIDATION_FAILED, {
          reason: 'INVALID_NUMERIC_ATTRIBUTE',
          attributeKey: attribute.attributeKey,
          value: attribute.value,
        });
      }
      valueNumber = String(parsed);
    }

    await tx.insert(variantAttributes).values({
      variantId,
      attributeId: definition.id,
      valueText: attribute.value,
      ...(valueNumber !== null ? { valueNumber } : {}),
    });
  }
  return ok(undefined);
}

export function deriveVariantKey(attrs: readonly VariantAttributeInput[]): string {
  return (
    attrs
      .slice()
      .sort((a, b) => a.attributeKey.localeCompare(b.attributeKey))
      .map((a) => a.value.toLowerCase())
      .join('-') || 'default'
  );
}

export function nullablePrice(value: number | null | undefined): string | null | undefined {
  return value == null ? value : String(value);
}

export function toProductAuditSnapshot(row: {
  id: number;
  slug: string | null;
  taxCategory: string | null;
  categoryId: number | null;
  brandId: number | null;
  isActive: boolean;
  firstActivatedAt: Date | null;
}) {
  return {
    id: row.id,
    slug: row.slug,
    taxCategory: row.taxCategory,
    categoryId: row.categoryId,
    brandId: row.brandId,
    isActive: row.isActive,
    firstActivatedAt: row.firstActivatedAt?.toISOString() ?? null,
  };
}

export function toCategoryAuditSnapshot(row: CategoryRow) {
  return {
    id: row.id,
    slug: row.slug,
    parentId: row.parentId,
    path: row.path,
    depth: row.depth,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
  };
}

export function toBrandAuditSnapshot(row: BrandRow) {
  return {
    id: row.id,
    slug: row.slug,
    isActive: row.isActive,
    localizedName: row.localizedName,
  };
}
