import { like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  getFilteredProducts,
  createProductService,
  getFilterableAttributesForCategory,
} from '@findeg/catalog';
import {
  attributes,
  brands,
  categories,
  categoryAttributes,
  products,
  productVariants,
} from '@findeg/db/schema/catalog';

import type { ProductListingSort } from '../../catalog-queries';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres/index';

describe('Product listing (PLP) on real Postgres', () => {
  let testDb: TestDatabase;
  let sequence = 0;
  const service = createProductService();

  beforeAll(() => {
    testDb = connectToTestDatabase();
  });
  afterAll(async () => testDb.close());
  // Other test files share this database, so every query is scoped to this suite's category.
  beforeEach(async () => {
    // Cascades remove variants.
    await testDb.db.delete(products).where(like(products.slug, 'listing-product-%'));
    await testDb.db.delete(categories).where(like(categories.slug, 'listing-cat-%'));
    await testDb.db.delete(brands).where(like(brands.slug, 'listing-brand-%'));
  });

  async function category() {
    sequence += 1;
    const [row] = await testDb.db
      .insert(categories)
      .values({
        slug: `listing-cat-${String(sequence)}`,
        localizedName: { en: `Cat ${String(sequence)}`, ar: `فئة ${String(sequence)}` },
      })
      .returning();
    return row;
  }

  async function brand() {
    sequence += 1;
    const [row] = await testDb.db
      .insert(brands)
      .values({
        slug: `listing-brand-${String(sequence)}`,
        localizedName: { en: `Brand ${String(sequence)}` },
      })
      .returning();
    return row;
  }

  async function product(input: {
    categoryId: number;
    price: string;
    brandId?: number;
    createdAt?: Date;
    extraVariantPrice?: string;
  }) {
    sequence += 1;
    const [row] = await testDb.db
      .insert(products)
      .values({
        slug: `listing-product-${String(sequence)}`,
        localizedName: { en: `Listing ${String(sequence)}`, ar: `منتج ${String(sequence)}` },
        localizedDescription: { en: `Desc ${String(sequence)}`, ar: `وصف ${String(sequence)}` },
        localizedLongDescription: { en: '', ar: '' },
        taxCategory: 'standard',
        categoryId: input.categoryId,
        brandId: input.brandId,
        createdAt: input.createdAt,
      })
      .returning();
    // The extra variant gets the lower id, so only the default-first order can surface the default.
    if (input.extraVariantPrice) {
      await testDb.db.insert(productVariants).values({
        productId: row.id,
        variantKey: 'extra',
        sku: `LISTING-${String(sequence)}-X`,
        basePrice: input.extraVariantPrice,
      });
    }
    await testDb.db.insert(productVariants).values({
      productId: row.id,
      variantKey: 'default',
      sku: `LISTING-${String(sequence)}`,
      basePrice: input.price,
      isDefault: true,
    });
    return row;
  }

  const ids = (result: { products: { id?: unknown }[] }) =>
    result.products.map((item) => Number(item.id));

  it('filters by any of several brands', async () => {
    const cat = await category();
    const [a, b, c] = [await brand(), await brand(), await brand()];
    const pa = await product({ categoryId: cat.id, price: '10', brandId: a.id });
    const pb = await product({ categoryId: cat.id, price: '10', brandId: b.id });
    await product({ categoryId: cat.id, price: '10', brandId: c.id });
    await product({ categoryId: cat.id, price: '10' });

    const result = await service.getFilteredProducts({
      categoryId: cat.id,
      brandIds: [a.id, b.id],
      sort: 'price_asc',
    });

    expect(ids(result).sort()).toEqual([pa.id, pb.id].sort());
    expect(result.total).toBe(2);
  });

  it("filters by an inclusive price range on the default variant's base price", async () => {
    const cat = await category();
    await product({ categoryId: cat.id, price: '4.99' });
    const low = await product({ categoryId: cat.id, price: '5.00' });
    // A cheaper non-default variant does not change the listing price.
    const high = await product({ categoryId: cat.id, price: '20.00', extraVariantPrice: '1.00' });
    await product({ categoryId: cat.id, price: '20.01' });

    const result = await service.getFilteredProducts({
      categoryId: cat.id,
      minPrice: 5,
      maxPrice: 20,
      sort: 'price_asc',
    });

    expect(ids(result)).toEqual([low.id, high.id]);
    expect(result.total).toBe(2);
    // Hydrated variants lead with the variant the listing priced, as cards display it.
    expect(Number(result.products[1].variants?.[0]?.basePrice)).toBe(20);
  });

  it('sorts by price and newest', async () => {
    const cat = await category();
    const day = (n: number) => new Date(Date.UTC(2026, 0, n));
    const p1 = await product({
      categoryId: cat.id,
      price: '30',
      createdAt: day(1),
    });
    const p2 = await product({
      categoryId: cat.id,
      price: '10',
      createdAt: day(3),
    });
    const p3 = await product({
      categoryId: cat.id,
      price: '20',
      createdAt: day(2),
    });
    const list = (sort: ProductListingSort) =>
      service.getFilteredProducts({ categoryId: cat.id, sort }).then(ids);

    expect(await list('price_asc')).toEqual([p2.id, p3.id, p1.id]);
    expect(await list('price_desc')).toEqual([p1.id, p3.id, p2.id]);
    expect(await list('newest')).toEqual([p2.id, p3.id, p1.id]);
  });

  it('paginates a stable order and reports the unpaginated total', async () => {
    const cat = await category();
    const created = [];
    for (const price of ['1', '2', '3', '4', '5']) {
      created.push(await product({ categoryId: cat.id, price }));
    }
    const page = (offset: number) =>
      service.getFilteredProducts({ categoryId: cat.id, sort: 'price_asc', limit: 2, offset });

    const [first, second, last] = await Promise.all([page(0), page(2), page(4)]);

    expect(ids(first)).toEqual([created[0].id, created[1].id]);
    expect(ids(second)).toEqual([created[2].id, created[3].id]);
    expect(ids(last)).toEqual([created[4].id]);
    expect([first.total, second.total, last.total]).toEqual([5, 5, 5]);
  });

  it('filters pack-aware in-stock products with exact totals and pagination', async () => {
    const cat = await category();

    const singleProd = await product({ categoryId: cat.id, price: '5' });
    const packOnlyProd = await product({ categoryId: cat.id, price: '50' });
    const sixPackProd = await product({ categoryId: cat.id, price: '30' });

    const allVariants = await testDb.db.select().from(productVariants);
    const singleVar = allVariants.find((v) => v.productId === singleProd.id);
    const packBaseVar = allVariants.find((v) => v.productId === packOnlyProd.id);
    const sixBaseVar = allVariants.find((v) => v.productId === sixPackProd.id);
    if (!singleVar || !packBaseVar || !sixBaseVar) {
      throw new Error('Expected seeded variants for pack-aware pagination test');
    }

    // Product 2: has an inactive base variant with 10 units and an active 12-unit pack -> OUT of stock!
    await testDb.db
      .update(productVariants)
      .set({ isActive: false, isDefault: false })
      .where(like(productVariants.sku, packBaseVar.sku));
    await testDb.db.insert(productVariants).values({
      productId: packOnlyProd.id,
      sku: `LP-PACK12-${String(++sequence)}`,
      variantKey: `pack12-${String(sequence)}`,
      localizedLabel: { en: 'Pack of 12', ar: 'عبوة 12' },
      isActive: true,
      isDefault: true,
      basePrice: '50',
      baseVariantId: packBaseVar.id,
      baseUnitQuantity: 12,
    });

    // Product 3: has an active 6-unit pack pointing to a base with 10 units -> floor(10/6) = 1 -> IN stock!
    await testDb.db
      .update(productVariants)
      .set({ isActive: false, isDefault: false })
      .where(like(productVariants.sku, sixBaseVar.sku));
    await testDb.db.insert(productVariants).values({
      productId: sixPackProd.id,
      sku: `LP-PACK6-${String(++sequence)}`,
      variantKey: `pack6-${String(sequence)}`,
      localizedLabel: { en: 'Pack of 6', ar: 'عبوة 6' },
      isActive: true,
      isDefault: true,
      basePrice: '30',
      baseVariantId: sixBaseVar.id,
      baseUnitQuantity: 6,
    });

    const availableBaseByVariantId = new Map<number, number>([
      [singleVar.id, 10],
      [packBaseVar.id, 10],
      [sixBaseVar.id, 10],
    ]);

    const page1 = await getFilteredProducts(
      {
        categoryId: cat.id,
        isActive: true,
        inStockOnly: true,
        availableBaseByVariantId,
        sort: 'price_asc',
        limit: 1,
        offset: 0,
      },
      testDb.db,
    );
    const page2 = await getFilteredProducts(
      {
        categoryId: cat.id,
        isActive: true,
        inStockOnly: true,
        availableBaseByVariantId,
        sort: 'price_asc',
        limit: 1,
        offset: 1,
      },
      testDb.db,
    );

    expect(page1.total).toBe(2);
    expect(page2.total).toBe(2);
    expect(page1.products.map((p) => p.id)).toEqual([singleProd.id]);
    expect(page2.products.map((p) => p.id)).toEqual([sixPackProd.id]);
  });

  it('inherits filterable attributes from ancestor categories', async () => {
    const parent = await category();
    const [child] = await testDb.db
      .insert(categories)
      .values({
        slug: `listing-cat-child-${String(++sequence)}`,
        parentId: parent.id,
        path: `/${String(parent.id)}/`,
        depth: 1,
        localizedName: { en: 'Child', ar: 'فرع' },
      })
      .returning();
    await testDb.db
      .update(categories)
      .set({ path: `/${String(parent.id)}/${String(child.id)}/` })
      .where(like(categories.slug, child.slug));

    const [attr] = await testDb.db
      .insert(attributes)
      .values({
        key: `listing_attr_${String(++sequence)}`,
        dataType: 'string',
        localizedLabel: { en: 'Nib Size', ar: 'مقاس السن' },
        isFilterable: true,
        isActive: true,
      })
      .returning();
    await testDb.db.insert(categoryAttributes).values({
      categoryId: parent.id,
      attributeId: attr.id,
    });

    const inherited = await getFilterableAttributesForCategory(child.id, testDb.db);
    expect(inherited.map((a) => a.id)).toContain(attr.id);
  });
});
