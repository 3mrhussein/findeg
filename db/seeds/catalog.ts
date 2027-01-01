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
    await db.insert(products).values(prepareSeedData(products, productsData));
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
