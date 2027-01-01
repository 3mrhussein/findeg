import { DomainError, type Money, moneyToDecimal } from '../common';
import { NEW_ARRIVAL_TAG_KEY, TAX_CATEGORIES } from './constants';
import type {
  ActivationResult,
  BilingualText,
  CatalogErrorCode,
  CategoryActivationInput,
  CategoryActivationIssue,
  PackLinkValidationResult,
  PackLinkVariantRef,
  ProductActivationInput,
  ProductActivationIssue,
  ProductVariant,
  ProductVariantProps,
  Sku,
  Tag,
} from './types';

/** A catalogue entry that breaks a catalogue rule. */
export class CatalogError extends DomainError<CatalogErrorCode> {}

/** A SKU from its text, as written. Blank or padded text is refused, never trimmed. */
export function sku(text: string): Sku {
  if (typeof text !== 'string') {
    throw new TypeError(`Expected a SKU as a string, received ${typeof text}`);
  }
  if (text.length === 0 || text.trim() !== text) {
    throw new CatalogError(
      'INVALID_SKU',
      `Invalid SKU ${JSON.stringify(text)}: expected non-empty text with no surrounding whitespace`,
    );
  }
  return text as Sku;
}

/**
 * A Product Variant from catalogue data. The SKU must be non-empty with no surrounding
 * whitespace, and a compare-at price must be above the price, so a strike-through price is
 * always a real saving.
 */
export function productVariant(props: ProductVariantProps): ProductVariant {
  checkCompareAtPrice(props.price, props.compareAtPrice);
  return { ...props, sku: sku(props.sku) };
}

/**
 * The compare-at rule on its own: a compare-at price, when present, must be strictly above the
 * price. Equal prices are refused, so no strike-through shows without a saving.
 */
export function checkCompareAtPrice(price: Money, compareAtPrice: Money | null): void {
  if (compareAtPrice !== null && compareAtPrice <= price) {
    throw new CatalogError(
      'COMPARE_AT_PRICE_NOT_ABOVE_PRICE',
      `Compare-at price ${moneyToDecimal(compareAtPrice)} must be above the price ${moneyToDecimal(price)}`,
    );
  }
}

/**
 * A product's Default Variant: the variant flagged default, otherwise the first in display
 * order. Being inactive does not stop a flagged variant being the default. A product with no
 * variants has none.
 */
export function defaultVariant<V extends Pick<ProductVariant, 'isDefault'>>(
  variants: readonly V[],
): V | undefined {
  return variants.find((variant) => variant.isDefault) ?? variants[0];
}

/**
 * The saving a compare-at price shows, as a whole percentage of the compare-at price, rounded
 * half up: `round((compareAt - price) / compareAt x 100)`. It is 0 with no compare-at price.
 */
export function discountPercentage(
  variant: Pick<ProductVariant, 'price' | 'compareAtPrice'>,
): number {
  const { compareAtPrice, price } = variant;
  if (compareAtPrice === null || compareAtPrice <= price) return 0;
  const saving = compareAtPrice - price;
  // Half up in whole numbers: floor((2 x saving x 100 + compareAt) / (2 x compareAt)).
  return Number((2n * saving * 100n + compareAtPrice) / (2n * compareAtPrice));
}

/** A product is a New Arrival when it carries the `new-arrival` tag. Its age plays no part. */
export function isNewArrival(productTags: readonly Pick<Tag, 'key'>[]): boolean {
  return productTags.some((tag) => tag.key === NEW_ARRIVAL_TAG_KEY);
}

const hasText = (value: string | null | undefined): boolean =>
  typeof value === 'string' && value.trim().length > 0;

const isBilingualPairConsistent = (text: BilingualText | null | undefined): boolean => {
  if (!text) return true;
  return hasText(text.en) === hasText(text.ar);
};

const TAX_CATEGORY_SET: ReadonlySet<string> = new Set(TAX_CATEGORIES);

/**
 * Pure activation gate for categories (ADR-0028).
 * Requires bilingual name and both-or-neither optional description.
 */
export function canActivateCategory(
  input: CategoryActivationInput,
): ActivationResult<CategoryActivationIssue> {
  const missing: CategoryActivationIssue[] = [];
  if (!hasText(input.localizedName.en)) missing.push('category_name_en');
  if (!hasText(input.localizedName.ar)) missing.push('category_name_ar');
  if (!isBilingualPairConsistent(input.localizedDescription)) {
    missing.push('category_description_pair');
  }
  return { ok: missing.length === 0, missing };
}

/**
 * Pure activation gate for products (ADR-0028).
 * Shared by dashboard forms, bulk actions, and Phase 4c import.
 */
export function canActivateProduct(
  input: ProductActivationInput,
): ActivationResult<ProductActivationIssue> {
  const missing: ProductActivationIssue[] = [];
  if (!hasText(input.slug)) missing.push('slug');
  if (!input.taxCategory || !TAX_CATEGORY_SET.has(input.taxCategory)) {
    missing.push('tax_category');
  }
  if (!hasText(input.localizedName.en)) missing.push('name_en');
  if (!hasText(input.localizedName.ar)) missing.push('name_ar');
  if (!hasText(input.localizedDescription.en)) missing.push('description_en');
  if (!hasText(input.localizedDescription.ar)) missing.push('description_ar');
  if (!isBilingualPairConsistent(input.localizedLongDescription)) {
    missing.push('long_description_pair');
  }
  if (input.categoryStatus !== 'active') missing.push('category_active');
  if (!input.variants.some((variant) => variant.status === 'active')) {
    missing.push('active_variant');
  }
  if (defaultVariant(input.variants)?.status !== 'active') {
    missing.push('default_variant_active');
  }
  if (
    input.variants.length > 1 &&
    input.variants.some(
      (variant) => !hasText(variant.localizedLabel?.en) || !hasText(variant.localizedLabel?.ar),
    )
  ) {
    missing.push('variant_labels_bilingual');
  }
  return { ok: missing.length === 0, missing };
}

/**
 * Computes purchasable pack quantity from base-unit availability:
 * `floor(max(0, availableBase) / baseUnitQuantity)`.
 */
export function availablePackQuantity(availableBase: number, baseUnitQuantity: number): number {
  if (!Number.isInteger(baseUnitQuantity) || baseUnitQuantity < 1) {
    throw new RangeError(
      `baseUnitQuantity must be a positive integer, received ${String(baseUnitQuantity)}`,
    );
  }
  if (availableBase <= 0) return 0;
  return Math.floor(availableBase / baseUnitQuantity);
}

/**
 * Validates a variant's pack/base link (ADR-0028):
 * - Base variants have `baseVariantId === null` and `baseUnitQuantity === 1`.
 * - Pack variants have `baseVariantId !== null`, integer `baseUnitQuantity >= 2`,
 *   same product, non-self reference, and a base variant that is not itself a pack.
 */
export function validatePackLink(
  variant: PackLinkVariantRef,
  baseVariant: PackLinkVariantRef | null,
): PackLinkValidationResult {
  if (!Number.isInteger(variant.baseUnitQuantity) || variant.baseUnitQuantity < 1) {
    return {
      ok: false,
      code: 'PACK_INVALID_BASE_UNIT_QUANTITY',
      message: 'baseUnitQuantity must be a positive integer',
    };
  }
  if (variant.baseVariantId === null) {
    if (variant.baseUnitQuantity !== 1) {
      return {
        ok: false,
        code: 'PACK_INVALID_BASE_UNIT_QUANTITY',
        message: 'Base variants must have baseUnitQuantity equal to 1',
      };
    }
    return { ok: true };
  }
  if (variant.baseUnitQuantity < 2) {
    return {
      ok: false,
      code: 'PACK_INVALID_BASE_UNIT_QUANTITY',
      message: 'Pack variants must have baseUnitQuantity of at least 2',
    };
  }
  if (variant.baseVariantId === variant.id) {
    return {
      ok: false,
      code: 'PACK_SELF_REFERENCE',
      message: 'A pack variant cannot reference itself as base',
    };
  }
  if (!baseVariant || baseVariant.id !== variant.baseVariantId) {
    return {
      ok: false,
      code: 'PACK_BASE_NOT_FOUND',
      message: 'Pack base variant was not found',
    };
  }
  if (baseVariant.productId !== variant.productId) {
    return {
      ok: false,
      code: 'PACK_BASE_WRONG_PRODUCT',
      message: 'Pack base variant must belong to the same product',
    };
  }
  if (baseVariant.baseVariantId !== null) {
    return {
      ok: false,
      code: 'PACK_BASE_CANNOT_BE_PACK',
      message: 'A pack base variant cannot itself be a pack',
    };
  }
  return { ok: true };
}
