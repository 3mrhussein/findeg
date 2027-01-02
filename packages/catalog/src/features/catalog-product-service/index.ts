import type { TagScope } from '@findeg/domain';
import { ID } from '@findeg/db/types';
import { type ProductFilters } from '../catalog-product-filters/types';
import { type IProductService } from '../catalog-i-product-service/types';
import { type Product } from '../catalog-product/index';
import { type Variant } from '../catalog-variant/index';
import { type Locale } from '@findeg/domain';
import type { ProductInput } from '../catalog-product-input/index';
import { productQueries } from '../catalog-queries';
import { defaultVariant as domainDefaultVariant } from '@findeg/domain';
import {
  asTranslationMap,
  pick,
  parse,
  translationMapBy,
  type TranslationMap,
} from '../../helpers/index';
import { Tag } from '../catalog-tag/index';
import { type ProductAttributeValue } from '../catalog-attribute/index';

export class ProductService implements IProductService {
  private mapToDomain(
    dbProduct: Awaited<ReturnType<typeof productQueries.getById>>,
    variants: Variant[] = [],
    categoryName?: string,
    brandName?: string,
    tags: Tag[] = [],
    attributes: ProductAttributeValue[] = [],
    language: Locale = 'en',
    hydratedDefaultVariant?: Variant,
  ): Promise<Product | null> {
    if (!dbProduct) return Promise.resolve(null);

    const nameMap = asTranslationMap(dbProduct.localizedName);
    const descMap = asTranslationMap(dbProduct.localizedDescription);
    const longDescMap = asTranslationMap(dbProduct.localizedLongDescription);

    return Promise.resolve({
      id: dbProduct.id,
      isActive: dbProduct.isActive,
      brandId: dbProduct.brandId ?? undefined,
      categoryId: dbProduct.categoryId ?? undefined,
      brandName,
      categoryName,
      // Resolved strings
      name: pick(nameMap, language),
      description: pick(descMap, language),
      longDescription: pick(longDescMap, language),
      slug: dbProduct.slug || '',
      // Localized JSONB
      localizedName: nameMap,
      localizedDescription: descMap,
      localizedLongDescription: longDescMap,
      hydratedDefaultVariant,
      variants,
      tags,
      attributes,
      createdAt: dbProduct.createdAt,
      updatedAt: dbProduct.updatedAt,
    });
  }

  private mapVariantToDomain(
    dbVariant: Omit<
      NonNullable<
        Awaited<ReturnType<typeof productQueries.getVariantsByProductIds>>[number]
      >[number],
      'basePrice' | 'strikePrice' | 'costPrice'
    > & {
      basePrice: string | number;
      strikePrice: string | number | null;
      costPrice: string | number | null;
    },
  ): Variant {
    const labelMap =
      (dbVariant.localizedLabel as TranslationMap | null) || translationMapBy(() => '');
    return {
      id: dbVariant.id,
      productId: dbVariant.productId,
      sku: dbVariant.sku,
      variantKey: dbVariant.variantKey,
      localizedLabel: labelMap,
      basePrice: String(dbVariant.basePrice),
      strikePrice: dbVariant.strikePrice ? String(dbVariant.strikePrice) : undefined,
      costPrice: dbVariant.costPrice ? String(dbVariant.costPrice) : undefined,
      isActive: dbVariant.isActive,
      sortOrder: dbVariant.sortOrder,
      isDefault: dbVariant.isDefault,
      mediaSet: dbVariant.mediaSet as Variant['mediaSet'],
      barcode: dbVariant.barcode || undefined,
      weightGrams: dbVariant.weightGrams || undefined,
      baseVariantId: dbVariant.baseVariantId,
      baseUnitQuantity: dbVariant.baseUnitQuantity,
      images: [],
      attributes: [],
    };
  }

  private mapTagToDomain(
    dbTag: Awaited<ReturnType<typeof productQueries.getProductTags>>[number],
  ): Tag {
    return {
      id: dbTag.id,
      key: dbTag.key,
      slug: dbTag.slug || '',
      group: dbTag.group,
      icon: dbTag.icon || undefined,
      color: dbTag.color || undefined,
      isActive: dbTag.isActive,
      scope: (dbTag.scope as TagScope | null) || 'catalog',
      createdAt: dbTag.createdAt,
      updatedAt: dbTag.updatedAt,
    };
  }

  /**
   * Retrieves all products with their brand, category, variants, and default variant.
   */
  async getAll(language?: Locale): Promise<Product[]> {
    const lang = parse(language);
    const results = await productQueries.getAllWithBrandAndCategory();

    if (results.length === 0) return [];

    const productIds = results.map((r) => r.product.id);
    const variantsMap = await productQueries.getVariantsByProductIds(productIds);

    const products: Product[] = [];
    for (const row of results) {
      const productVariantsList = (variantsMap[row.product.id] || []).map((v) =>
        this.mapVariantToDomain(v),
      );
      const defaultVariant = domainDefaultVariant(productVariantsList);

      const catName = row.category
        ? pick(asTranslationMap(row.category.localizedName), lang)
        : undefined;
      const brandNameStr = row.brand
        ? pick(asTranslationMap(row.brand.localizedName), lang)
        : undefined;

      const domain = await this.mapToDomain(
        row.product,
        productVariantsList,
        catName,
        brandNameStr,
        [],
        [],
        lang,
        defaultVariant,
      );

      if (domain) products.push(domain);
    }

    return products;
  }

  /**
   * Retrieves a single product by ID with its brand, category, variants, and default variant.
   */
  async getById(id: ID, language?: Locale): Promise<Product | null> {
    const lang = parse(language);
    const result = await productQueries.getByIdWithBrandAndCategory(id);

    if (!result) return null;

    const variants = await productQueries.getVariantsByProductIds([id]);
    const tagsData = await productQueries.getProductTags(id);
    const attrs = await productQueries.getProductAttributes(id);

    const productVariantsList = (variants[id] || []).map((v) => this.mapVariantToDomain(v));
    const defaultVariant = domainDefaultVariant(productVariantsList);

    const catName = result.category
      ? pick(asTranslationMap(result.category.localizedName), lang)
      : undefined;
    const brandNameStr = result.brand
      ? pick(asTranslationMap(result.brand.localizedName), lang)
      : undefined;
    const tags = tagsData.map((t) => this.mapTagToDomain(t));

    return this.mapToDomain(
      result.product,
      productVariantsList,
      catName,
      brandNameStr,
      tags,
      attrs,
      lang,
      defaultVariant,
    );
  }

  /**
   * Batch variant of getById: five queries total regardless of how many ids.
   * Returns products in the order of `ids`; ids that do not exist are omitted.
   */
  async getByIds(ids: ID[], language?: Locale): Promise<Product[]> {
    if (ids.length === 0) return [];
    const lang = parse(language);
    const numericIds = ids;

    const [rows, variantsMap, tagsMap, attrsMap] = await Promise.all([
      productQueries.getByIdsWithBrandAndCategory(numericIds),
      productQueries.getVariantsByProductIds(numericIds),
      productQueries.getProductTagsByProductIds(numericIds),
      productQueries.getProductAttributesByProductIds(numericIds),
    ]);
    const rowById = new Map(rows.map((r) => [r.product.id, r]));

    const products: Product[] = [];
    for (const id of numericIds) {
      const row = rowById.get(id);
      if (!row) continue;
      const variants = (variantsMap[id] || []).map((v) => this.mapVariantToDomain(v));
      const defaultVariant = domainDefaultVariant(variants);
      const catName = row.category
        ? pick(asTranslationMap(row.category.localizedName), lang)
        : undefined;
      const brandName = row.brand
        ? pick(asTranslationMap(row.brand.localizedName), lang)
        : undefined;
      const domain = await this.mapToDomain(
        row.product,
        variants,
        catName,
        brandName,
        (tagsMap[id] || []).map((t) => this.mapTagToDomain(t)),
        attrsMap[id] || [],
        lang,
        defaultVariant,
      );
      if (domain) products.push(domain);
    }
    return products;
  }

  async getBySlug(slug: string, language?: Locale): Promise<Product | null> {
    const lang = parse(language);
    const product = await productQueries.getBySlug(slug);

    if (!product) return null;

    return this.getById(product.id, lang);
  }

  async getFeaturedProducts(limit: number = 8, language?: Locale): Promise<Product[]> {
    const lang = parse(language);
    const results = await productQueries.getFeatured(limit);

    if (results.length === 0) return [];

    const all = await Promise.all(results.map((r) => this.getById(r.id, lang)));
    return all.filter((p): p is Product => p !== null);
  }

  async searchProducts(query: string, language?: Locale): Promise<Product[]> {
    const lang = parse(language);
    const results = await productQueries.search(query, lang);

    if (results.length === 0) return [];

    const all = await Promise.all(results.map((r) => this.getById(r.id, lang)));
    return all.filter((p): p is Product => p !== null);
  }

  async getByCategory(categoryId: ID, language?: Locale): Promise<Product[]> {
    const lang = parse(language);
    const results = await productQueries.getByCategory(categoryId);

    if (results.length === 0) return [];

    const all = await Promise.all(results.map((r) => this.getById(r.id, lang)));
    return all.filter((p): p is Product => p !== null);
  }

  async getRelatedProducts(
    product: Product,
    limit: number = 4,
    language?: Locale,
  ): Promise<Product[]> {
    const { products } = await this.getFilteredProducts(
      {
        categoryId: product.categoryId,
        limit: limit + 5,
        isActive: true,
      },
      language,
    );

    return products.filter((p) => p.id !== product.id).slice(0, limit);
  }

  async getTopSellingProducts(limit: number = 4, language?: Locale): Promise<Product[]> {
    const { products } = await this.getFilteredProducts(
      {
        limit,
        isActive: true,
      },
      language,
    );

    return products;
  }

  async getFilteredProducts(
    filters: ProductFilters,
    language?: Locale,
  ): Promise<{ products: Product[]; total: number }> {
    const lang = parse(language);
    const { products, total } = await productQueries.getFiltered({
      isActive: filters.isActive,
      categoryId: filters.categoryId,
      brandId: filters.brandId,
      brandIds: filters.brandIds,
      minPrice: filters.minPrice,
      maxPrice: filters.maxPrice,
      inStockOnly: filters.inStockOnly,
      availableBaseByVariantId: filters.availableBaseByVariantId,
      attributeFilters: filters.attributeFilters,
      sort: filters.sort,
      offset: filters.offset,
      limit: filters.limit,
    });

    if (products.length === 0) return { products: [], total: 0 };

    return {
      products: await this.getByIds(
        products.map((r) => r.id),
        lang,
      ),
      total,
    };
  }

  async getPriceBounds(categoryId?: number): Promise<{ minPrice: number; maxPrice: number }> {
    return productQueries.getPriceBounds(categoryId);
  }

  async getProductsByTagIds(tagIds: number[], language?: Locale): Promise<Product[]> {
    if (tagIds.length === 0) return [];
    const lang = parse(language);
    const rows = await productQueries.getProductsByTagIds(tagIds);
    if (rows.length === 0) return [];
    return this.getByIds(
      rows.map((r) => r.id),
      lang,
    );
  }

  async create(input: ProductInput): Promise<Product> {
    const localizedName = Object.fromEntries(input.translations.map((t) => [t.language, t.name]));
    const localizedDescription = Object.fromEntries(
      input.translations.map((t) => [t.language, t.description]),
    );
    const localizedLongDescription = Object.fromEntries(
      input.translations.map((t) => [t.language, t.longDescription]),
    );

    const newProduct = await productQueries.create({
      isActive: input.isActive ?? true,
      categoryId: input.categoryId,
      brandId: input.brandId,
      localizedName: asTranslationMap(localizedName),
      localizedDescription: asTranslationMap(localizedDescription),
      localizedLongDescription: asTranslationMap(localizedLongDescription),
    });

    const result = await this.getById(newProduct.id);
    if (!result) throw new Error(`Failed to retrieve created product ${String(newProduct.id)}`);

    return result;
  }

  async update(id: ID, input: ProductInput): Promise<Product> {
    const localizedName = Object.fromEntries(input.translations.map((t) => [t.language, t.name]));
    const localizedDescription = Object.fromEntries(
      input.translations.map((t) => [t.language, t.description]),
    );
    const localizedLongDescription = Object.fromEntries(
      input.translations.map((t) => [t.language, t.longDescription]),
    );

    await productQueries.update(id, {
      isActive: input.isActive,
      categoryId: input.categoryId,
      brandId: input.brandId,
      localizedName: asTranslationMap(localizedName),
      localizedDescription: asTranslationMap(localizedDescription),
      localizedLongDescription: asTranslationMap(localizedLongDescription),
    });

    const result = await this.getById(id);
    if (!result) throw new Error(`Failed to retrieve updated product ${String(id)}`);

    return result;
  }
}
