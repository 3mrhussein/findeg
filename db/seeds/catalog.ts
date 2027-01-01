import { normalizeSearchText } from '@findeg/domain';
import {
  attributeOptions,
  attributes,
  brands,
  categories,
  categoryAttributes,
  collections,
  collectionTags,
  products,
  productTags,
  productVariants,
  searchLogs,
  tags,
  variantAttributes,
  variantImages,
} from '../src/schema/catalog';
import type { Db } from '../src/connection';
import { prepareSeedData, ensureParents } from './helpers';

const SEARCH_NAME_SEPARATOR = ' | ';

function collectUniqueNormalized(values: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (!raw) continue;
    const normalized = normalizeSearchText(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function localizedPair(
  map: { en?: string | null; ar?: string | null } | undefined,
): (string | null | undefined)[] {
  return map ? [map.en, map.ar] : [];
}

import brandsData from './data/brands.json';
import categoriesData from './data/categories.json';
import productsData from './data/products.json';
import productVariantsData from './data/product_variants.json';
import variantImagesData from './data/variant_images.json';
import variantAttributesData from './data/variant_attributes.json';
import tagsData from './data/tags.json';
import collectionsData from './data/collections.json';
import productTagsData from './data/product_tags.json';
import collectionTagsData from './data/collection_tags.json';
import attributesData from './data/attributes.json';
import categoryAttributesData from './data/category_attributes.json';
import attributeOptionsData from './data/attribute_options.json';
import searchLogsData from './data/search_logs.json';

export async function seedCatalog(db: Db) {
  console.log('🌱 Seeding Catalog Domain...');

  // Level 1: Independent Tables
  if (brandsData.length > 0) {
    console.log('  - Seeding Brands...');
    await db.insert(brands).values(prepareSeedData(brands, brandsData));
  }
  if (categoriesData.length > 0) {
    console.log('  - Seeding Categories...');
    await db.insert(categories).values(prepareSeedData(categories, categoriesData));
  }
  if (tagsData.length > 0) {
    console.log('  - Seeding Tags...');
    await db.insert(tags).values(prepareSeedData(tags, tagsData));
  }
  if (collectionsData.length > 0) {
    console.log('  - Seeding Collections...');
    await db.insert(collections).values(prepareSeedData(collections, collectionsData));
  }
  if (attributesData.length > 0) {
    console.log('  - Seeding Attributes...');
    await db.insert(attributes).values(prepareSeedData(attributes, attributesData));
  }
  if (attributeOptionsData.length > 0) {
    console.log('  - Seeding Attribute Options...');
    await ensureParents(db, [{ table: attributes, name: '"catalog"."attributes"' }]);
    await db
      .insert(attributeOptions)
      .values(prepareSeedData(attributeOptions, attributeOptionsData));
  }
  if (categoryAttributesData.length > 0) {
    console.log('  - Seeding Category Attributes...');
    await ensureParents(db, [
      { table: categories, name: '"catalog"."categories"' },
      { table: attributes, name: '"catalog"."attributes"' },
    ]);
    await db
      .insert(categoryAttributes)
      .values(prepareSeedData(categoryAttributes, categoryAttributesData));
  }

  // Level 2: Products (depends on brands, categories)
  if (productsData.length > 0) {
    console.log('  - Seeding Products...');
    await ensureParents(db, [
      { table: brands, name: '"catalog"."brands"' },
      { table: categories, name: '"catalog"."categories"' },
    ]);
    const brandNameById = new Map(brandsData.map((brand) => [brand.id, brand.localizedName]));
    const categoryNameById = new Map(
      categoriesData.map((category) => [category.id, category.localizedName]),
    );
    const variantsByProductId = new Map<number, typeof productVariantsData>();
    for (const variant of productVariantsData) {
      const existing = variantsByProductId.get(variant.productId);
      if (existing) {
        existing.push(variant);
      } else {
        variantsByProductId.set(variant.productId, [variant]);
      }
    }

    const productsWithSearch = productsData.map((product) => {
      const variants = variantsByProductId.get(product.id) ?? [];
      const brandName = product.brandId !== null ? brandNameById.get(product.brandId) : undefined;
      const categoryName =
        product.categoryId !== null ? categoryNameById.get(product.categoryId) : undefined;
      const searchName = collectUniqueNormalized(localizedPair(product.localizedName)).join(
        SEARCH_NAME_SEPARATOR,
      );
      const searchText = collectUniqueNormalized([
        ...localizedPair(product.localizedName),
        ...localizedPair(product.localizedDescription),
        ...localizedPair(product.localizedLongDescription),
        ...variants.map((variant) => variant.sku),
        ...localizedPair(brandName),
        ...localizedPair(categoryName),
        ...variants.flatMap((variant) => localizedPair(variant.localizedLabel)),
      ]).join(' ');
      return {
        ...product,
        searchName,
        searchText,
      };
    });

    await db.insert(products).values(prepareSeedData(products, productsWithSearch));
  }

  // Level 3: Base Variants first, then Pack Variants (self-referencing composite FK)
  if (productVariantsData.length > 0) {
    console.log('  - Seeding Product Variants...');
    await ensureParents(db, [{ table: products, name: '"catalog"."products"' }]);
    const baseVariants = productVariantsData.filter((v) => v.baseVariantId === null);
    const packVariants = productVariantsData.filter((v) => v.baseVariantId !== null);
    if (baseVariants.length > 0) {
      await db.insert(productVariants).values(prepareSeedData(productVariants, baseVariants));
    }
    if (packVariants.length > 0) {
      await db.insert(productVariants).values(prepareSeedData(productVariants, packVariants));
    }
  }

  if (variantImagesData.length > 0) {
    console.log('  - Seeding Variant Images...');
    await ensureParents(db, [{ table: productVariants, name: '"catalog"."product_variants"' }]);
    await db.insert(variantImages).values(prepareSeedData(variantImages, variantImagesData));
  }

  if (variantAttributesData.length > 0) {
    console.log('  - Seeding Variant Attributes...');
    await ensureParents(db, [
      { table: productVariants, name: '"catalog"."product_variants"' },
      { table: attributes, name: '"catalog"."attributes"' },
    ]);
    await db
      .insert(variantAttributes)
      .values(prepareSeedData(variantAttributes, variantAttributesData));
  }

  if (productTagsData.length > 0) {
    console.log('  - Seeding Product Tags...');
    await ensureParents(db, [
      { table: products, name: '"catalog"."products"' },
      { table: tags, name: '"catalog"."tags"' },
    ]);
    await db.insert(productTags).values(prepareSeedData(productTags, productTagsData));
  }

  if (collectionTagsData.length > 0) {
    console.log('  - Seeding Collection Tags...');
    await ensureParents(db, [
      { table: collections, name: '"catalog"."collections"' },
      { table: tags, name: '"catalog"."tags"' },
    ]);
    await db.insert(collectionTags).values(prepareSeedData(collectionTags, collectionTagsData));
  }

  if (searchLogsData.length > 0) {
    console.log('  - Seeding Search Logs...');
    await db.insert(searchLogs).values(prepareSeedData(searchLogs, searchLogsData));
  }
}
