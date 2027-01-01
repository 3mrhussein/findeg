import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, describe, expect, inject, it } from 'vitest';
import {
  attributeOptions,
  attributes,
  categories,
  categoryAttributes,
  products,
  productVariants,
  searchLogs,
} from '../schema/catalog';

const client = postgres(inject('integrationDatabaseUrl'), {
  max: 1,
  onnotice: () => {},
  transform: { undefined: null },
});
const db = drizzle(client);

afterAll(async () => {
  await client.end({ timeout: 5 });
});

function expectPgCode(err: unknown, code: string) {
  const e = err as { code?: string; cause?: { code?: string } };
  const actual = e.code ?? e.cause?.code;
  expect(actual, String(err)).toBe(code);
}

describe('catalogue v2 migration 0004 database constraints', () => {
  it('enforces bilingual activation checks on categories and products', async () => {
    const [inactiveCat] = await db
      .insert(categories)
      .values({
        slug: 'draft-cat-v2',
        localizedName: { en: 'Draft' },
        localizedDescription: { en: 'Half filled' },
        isActive: false,
      })
      .returning();
    expect(inactiveCat?.id).toBeGreaterThan(0);

    await expect(
      db.insert(categories).values({
        slug: 'bad-active-cat-ar',
        localizedName: { en: 'Missing AR' },
        isActive: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expectPgCode(err, '23514');
      return true;
    });

    await expect(
      db.insert(categories).values({
        slug: 'bad-active-cat-desc',
        localizedName: { en: 'Good EN', ar: 'جيد' },
        localizedDescription: { en: 'Only EN' },
        isActive: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expectPgCode(err, '23514');
      return true;
    });

    const [activeCat] = await db
      .insert(categories)
      .values({
        slug: 'good-active-cat-v2',
        localizedName: { en: 'Pens', ar: 'أقلام' },
        localizedDescription: {},
        isActive: true,
      })
      .returning();

    const [inactiveProd] = await db
      .insert(products)
      .values({
        localizedName: { en: 'Draft Product' },
        localizedDescription: { en: '', ar: '' },
        localizedLongDescription: { en: '', ar: '' },
        categoryId: activeCat?.id,
        isActive: false,
      })
      .returning();
    expect(inactiveProd?.id).toBeGreaterThan(0);

    await expect(
      db.insert(products).values({
        slug: 'missing-tax-cat',
        localizedName: { en: 'Pencil', ar: 'قلم' },
        localizedDescription: { en: 'HB pencil', ar: 'قلم رصاص' },
        localizedLongDescription: { en: '', ar: '' },
        taxCategory: null,
        categoryId: activeCat?.id,
        isActive: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expectPgCode(err, '23514');
      return true;
    });

    await expect(
      db.insert(products).values({
        slug: 'bad-tax-cat',
        localizedName: { en: 'Pencil', ar: 'قلم' },
        localizedDescription: { en: 'HB pencil', ar: 'قلم رصاص' },
        localizedLongDescription: { en: '', ar: '' },
        taxCategory: 'luxury',
        categoryId: activeCat?.id,
        isActive: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expectPgCode(err, '23514');
      return true;
    });

    await expect(
      db.insert(products).values({
        slug: 'missing-ar-desc',
        localizedName: { en: 'Pencil', ar: 'قلم' },
        localizedDescription: { en: 'HB pencil', ar: '  ' },
        localizedLongDescription: { en: '', ar: '' },
        taxCategory: 'standard',
        categoryId: activeCat?.id,
        isActive: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expectPgCode(err, '23514');
      return true;
    });

    await expect(
      db.insert(products).values({
        slug: 'half-long-desc',
        localizedName: { en: 'Pencil', ar: 'قلم' },
        localizedDescription: { en: 'HB pencil', ar: 'قلم رصاص' },
        localizedLongDescription: { en: 'Long only EN' },
        taxCategory: 'standard',
        categoryId: activeCat?.id,
        isActive: true,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expectPgCode(err, '23514');
      return true;
    });
  });

  it('enforces pack checks, same-product composite FK, attribute data_type check, and PII-free search_logs', async () => {
    const [cat] = await db
      .insert(categories)
      .values({
        slug: 'pack-test-cat',
        localizedName: { en: 'Pencils', ar: 'أقلام رصاص' },
        localizedDescription: {},
        isActive: true,
      })
      .returning();

    const [p1, p2] = await db
      .insert(products)
      .values([
        {
          slug: 'pack-test-p1',
          localizedName: { en: 'P1', ar: 'م1' },
          localizedDescription: { en: 'D1', ar: 'و1' },
          localizedLongDescription: { en: '', ar: '' },
          taxCategory: 'standard',
          categoryId: cat?.id,
          isActive: true,
        },
        {
          slug: 'pack-test-p2',
          localizedName: { en: 'P2', ar: 'م2' },
          localizedDescription: { en: 'D2', ar: 'و2' },
          localizedLongDescription: { en: '', ar: '' },
          taxCategory: 'exempt',
          categoryId: cat?.id,
          isActive: true,
        },
      ])
      .returning();

    const [base1] = await db
      .insert(productVariants)
      .values({
        productId: p1.id,
        sku: 'PK-BASE-1',
        variantKey: 'single',
        basePrice: '5.00',
        baseVariantId: null,
        baseUnitQuantity: 1,
        isDefault: true,
      })
      .returning();

    await expect(
      db.insert(productVariants).values({
        productId: p1.id,
        sku: 'PK-BAD-BASE',
        variantKey: 'bad-base',
        basePrice: '5.00',
        baseVariantId: null,
        baseUnitQuantity: 2,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expectPgCode(err, '23514');
      return true;
    });

    await expect(
      db.insert(productVariants).values({
        productId: p2.id,
        sku: 'PK-CROSS-PROD',
        variantKey: 'cross',
        basePrice: '50.00',
        baseVariantId: base1.id,
        baseUnitQuantity: 12,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expectPgCode(err, '23503');
      return true;
    });

    const [pack12] = await db
      .insert(productVariants)
      .values({
        productId: p1.id,
        sku: 'PK-BOX-12',
        variantKey: 'box-12',
        basePrice: '55.00',
        baseVariantId: base1.id,
        baseUnitQuantity: 12,
      })
      .returning();
    expect(pack12?.baseUnitQuantity).toBe(12);

    await expect(
      db.insert(attributes).values({
        key: 'bad-type-attr',
        dataType: 'text',
        localizedLabel: { en: 'Bad', ar: 'سيئ' },
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expectPgCode(err, '23514');
      return true;
    });

    const [enumAttr] = await db
      .insert(attributes)
      .values({
        key: 'tip-size',
        dataType: 'enum',
        localizedLabel: { en: 'Tip Size', ar: 'سمك السن' },
      })
      .returning();

    await db.insert(categoryAttributes).values({
      categoryId: cat.id,
      attributeId: enumAttr.id,
      sortOrder: 0,
      isRequired: true,
    });
    await db.insert(attributeOptions).values({
      attributeId: enumAttr.id,
      key: '0.7mm',
      localizedLabel: { en: '0.7mm', ar: '٠.٧مم' },
    });

    const [log] = await db
      .insert(searchLogs)
      .values({
        query: 'pencil',
        locale: 'en',
        resultsCount: 2,
      })
      .returning();
    expect(log?.query).toBe('pencil');
  });
});
