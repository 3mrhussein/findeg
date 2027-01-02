import type { TaxCategory } from '@findeg/domain';
import type { Locale, TranslationMap } from '../catalog-locale';
import type {
  BeforeDeleteVariants,
  CatalogExecutor,
  CatalogTransaction,
} from '../../helpers/database';
import type { BrandInput } from '../catalog-brand-input';
import type { CategoryInput } from '../catalog-category-input';
import type { CollectionInput } from '../catalog-collection-input';
import type { TagInput } from '../catalog-tag-input';
import type { VariantDimension } from '../catalog-variant-dimension';
import type { ImageInput, PricingMode, VariantAttributeInput } from '../catalog-variant-input';
import { CATALOG_ERROR_CODES } from './constants';

export type CatalogErrorCode = (typeof CATALOG_ERROR_CODES)[keyof typeof CATALOG_ERROR_CODES];

export interface CatalogCommandOptions {
  readonly executor?: CatalogExecutor;
  readonly now?: Date;
}

export interface ProductCommandOptions extends CatalogCommandOptions {
  /** In-transaction hook (e.g. `inventory.deleteUnusedVariantBalances`) called before variant deletion. */
  readonly beforeDeleteVariants?: BeforeDeleteVariants;
  /** Coarse flag supplied by the app seam when inventory reports history for target variant(s). */
  readonly hasStockHistory?: boolean;
  /** Per-variant stock history set supplied by the app seam via `@findeg/inventory`. */
  readonly variantIdsWithStockHistory?: ReadonlySet<number> | readonly number[];
  /**
   * Optional in-transaction stock-history resolver called while holding product/variant row locks
   * (eliminates TOCTOU races on unactivated pack-link edits and draft variant deletions).
   */
  readonly resolveVariantIdsWithStockHistory?: (
    tx: CatalogTransaction,
    variantIds: readonly number[],
  ) => Promise<ReadonlySet<number> | readonly number[]>;
}

export interface CreateVariantCommandInput {
  readonly sku: string;
  readonly localizedLabel: { en: string; ar?: string };
  readonly sortOrder?: number;
  readonly isDefault?: boolean;
  readonly isActive?: boolean;
  readonly baseVariantId?: number | null;
  readonly baseUnitQuantity?: number;
  readonly basePrice: number;
  readonly strikePrice?: number | null;
  readonly costPrice?: number | null;
  readonly weightGrams?: number | null;
  readonly barcode?: string | null;
  readonly mediaSet?: Record<string, unknown> | null;
  readonly images?: readonly ImageInput[];
  readonly attributes?: readonly VariantAttributeInput[];
}

export interface UpdateVariantCommandInput {
  readonly id: number;
  readonly sku?: string;
  readonly localizedLabel?: TranslationMap;
  readonly sortOrder?: number;
  readonly isDefault?: boolean;
  readonly isActive?: boolean;
  readonly baseVariantId?: number | null;
  readonly baseUnitQuantity?: number;
  readonly basePrice?: number;
  readonly strikePrice?: number | null;
  readonly costPrice?: number | null;
  readonly weightGrams?: number | null;
  readonly barcode?: string | null;
  readonly mediaSet?: Record<string, unknown> | null;
  readonly images?: readonly ImageInput[];
  readonly attributes?: readonly VariantAttributeInput[];
}

export interface CreateProductCommandInput {
  readonly localizedName: TranslationMap;
  readonly localizedDescription?: TranslationMap;
  readonly localizedLongDescription?: TranslationMap;
  readonly slug?: string | null;
  readonly taxCategory?: TaxCategory | (string & {}) | null;
  readonly categoryId?: number | null;
  readonly brandId?: number | null;
  readonly tagIds?: readonly number[];
  readonly isActive: boolean;
  readonly pricingMode: PricingMode;
  readonly sharedBasePrice?: number;
  readonly sharedStrikePrice?: number | null;
  readonly sharedCostPrice?: number | null;
  readonly variants: readonly CreateVariantCommandInput[];
}

export interface UpdateProductCommandInput {
  readonly localizedName?: TranslationMap;
  readonly localizedDescription?: TranslationMap;
  readonly localizedLongDescription?: TranslationMap;
  readonly slug?: string | null;
  readonly taxCategory?: TaxCategory | (string & {}) | null;
  readonly categoryId?: number | null;
  readonly brandId?: number | null;
  readonly tagIds?: readonly number[];
  readonly isActive?: boolean;
  readonly pricingMode?: PricingMode;
  readonly sharedBasePrice?: number;
  readonly sharedStrikePrice?: number | null;
  readonly sharedCostPrice?: number | null;
  readonly variants?: readonly (UpdateVariantCommandInput | CreateVariantCommandInput)[];
  readonly variantsToDelete?: readonly number[];
  readonly variantsToDeactivate?: readonly number[];
}

export interface CategoryCommandInput extends Partial<Omit<CategoryInput, 'translations'>> {
  readonly translations?: CategoryInput['translations'];
  readonly localizedName?: TranslationMap;
  readonly localizedDescription?: Partial<Record<Locale, string>>;
}

export type BrandCommandInput = Partial<BrandInput>;
export type CollectionCommandInput = Partial<CollectionInput>;
export type TagCommandInput = Partial<TagInput>;

export interface GenerateVariantsCommandInput {
  readonly productId: number;
  readonly dimensions: readonly VariantDimension[];
  readonly defaults: Partial<CreateVariantCommandInput>;
}

export interface UpsertVariantImagesCommandInput {
  readonly variantId: number;
  readonly images: readonly ImageInput[];
}

export type ProductVariantEditRow = {
  id: number;
  productId: number;
  sku: string;
  variantKey: string;
  localizedLabel: TranslationMap;
  sortOrder: number;
  isDefault: boolean;
  isActive: boolean;
  baseVariantId: number | null;
  baseUnitQuantity: number;
  basePrice: number;
  strikePrice: number | null;
  costPrice: number | null;
  weightGrams: number | null;
  barcode: string | null;
  firstActivatedAt: Date | null;
  images: Array<{
    id: number;
    variantId: number;
    url: string;
    alt: string | null;
    displayOrder: number;
  }>;
  attributes: Array<{
    variantId: number;
    attributeId: number;
    key: string;
    valueText: string | null;
    valueNumber: string | null;
  }>;
};

export interface ProductListFilters {
  readonly search?: string;
  readonly categoryIds?: number[];
  readonly brandIds?: number[];
  readonly status?: 'active' | 'inactive';
  readonly completeness?: 'complete' | 'no-category' | 'no-images' | 'no-price' | 'draft';
  readonly page?: number;
  readonly pageSize?: number;
  readonly sortBy?: 'name' | 'price' | 'stock' | 'updatedAt';
  readonly sortDir?: 'asc' | 'desc';
}

export interface ProductListItem {
  readonly id: number;
  readonly sku: string;
  readonly localizedName: TranslationMap;
  readonly categoryId: number | null;
  readonly categoryName: string | null;
  readonly brandId: number | null;
  readonly brandName: string | null;
  readonly isActive: boolean;
  readonly variantCount: number;
  readonly defaultVariantPrice: number | null;
  readonly totalStock: number;
  readonly hasImages: boolean;
  readonly completeness: 'complete' | 'no-category' | 'no-images' | 'no-price' | 'draft';
  readonly updatedAt: Date;
  readonly thumbnailUrl: string | null;
}

export interface ProductListResult {
  readonly products: ProductListItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}

export interface ProductEditData {
  readonly id: number;
  readonly slug: string | null;
  readonly taxCategory: string | null;
  readonly localizedName: TranslationMap;
  readonly localizedDescription: TranslationMap;
  readonly localizedLongDescription: TranslationMap;
  readonly localizedContent: {
    readonly name: TranslationMap;
    readonly description: TranslationMap;
    readonly longDescription: TranslationMap;
  };
  readonly categoryId: number | null;
  readonly brandId: number | null;
  readonly isActive: boolean;
  readonly firstActivatedAt: Date | null;
  readonly variants: ProductVariantEditRow[];
  readonly tags: Array<{
    id: number;
    group: string;
    key: string;
    slug: string;
    icon: string | null;
    color: string | null;
    isActive: boolean;
    scope: string;
  }>;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}
