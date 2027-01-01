import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import {
  businessPartners,
  products,
  productVariants,
  schoolSupplyListItems,
  schoolSupplyLists,
} from '@findeg/db/schema';
import {
  VariantReferencedByPublishedSupplyListError,
  cleanupDeletedVariantSupplyLists,
} from '@findeg/school-lists';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';

let testDb: TestDatabase;
const createdProductIds: number[] = [];
const createdPartnerIds: number[] = [];

beforeAll(() => {
  testDb = connectToTestDatabase();
});

afterAll(async () => {
  if (createdPartnerIds.length) {
    await testDb.db
      .delete(schoolSupplyLists)
      .where(inArray(schoolSupplyLists.businessPartnerId, createdPartnerIds));
    await testDb.db.delete(businessPartners).where(inArray(businessPartners.id, createdPartnerIds));
  }
  if (createdProductIds.length) {
    await testDb.db.delete(products).where(inArray(products.id, createdProductIds));
  }
  await testDb.close();
});

async function seedPartnerAndVariant(tag: string) {
  const suffix = `${tag}-${String(Date.now())}-${String(Math.floor(Math.random() * 10000))}`;
  const [partner] = await testDb.db
    .insert(businessPartners)
    .values({
      code: `vc-sl-${suffix}`,
      nameEn: `VC SL ${suffix}`,
      nameAr: `VC SL ${suffix}`,
      status: 'active',
    })
    .returning();
  createdPartnerIds.push(partner.id);

  const [product] = await testDb.db
    .insert(products)
    .values({
      slug: `vc-sl-p-${suffix}`,
      localizedName: { en: `VC SL Product ${suffix}` },
      localizedDescription: { en: '' },
      localizedLongDescription: { en: '' },
    })
    .returning();
  createdProductIds.push(product.id);

  const [variant] = await testDb.db
    .insert(productVariants)
    .values({
      productId: product.id,
      variantKey: 'default',
      sku: `VCSL-${suffix}`,
      basePrice: '10.00',
    })
    .returning();

  return { partner, product, variant, suffix };
}

describe('cleanupDeletedVariantSupplyLists (without relying on FK actions)', () => {
  it('clears default variantId on draft school supply list items', async () => {
    const { partner, variant } = await seedPartnerAndVariant('draft');
    const [list] = await testDb.db
      .insert(schoolSupplyLists)
      .values({
        businessPartnerId: partner.id,
        grade: 'Grade 1',
        academicYear: '2026-2027',
        localizedTitle: { en: 'Draft List' },
        status: 'draft',
      })
      .returning();
    const [item] = await testDb.db
      .insert(schoolSupplyListItems)
      .values({
        listId: list.id,
        variantId: variant.id,
        localizedLabel: { en: 'Notebook' },
      })
      .returning();

    await testDb.db.transaction(async (tx) => {
      await cleanupDeletedVariantSupplyLists([variant.id], tx);
    });

    const [after] = await testDb.db
      .select()
      .from(schoolSupplyListItems)
      .where(eq(schoolSupplyListItems.id, item.id));
    expect(after.variantId).toBeNull();
  });

  it('refuses deletion when variant is default on a published list item and leaves draft items unchanged', async () => {
    const { partner, variant, suffix } = await seedPartnerAndVariant('pub');
    const [draftList] = await testDb.db
      .insert(schoolSupplyLists)
      .values({
        businessPartnerId: partner.id,
        grade: 'Grade 2',
        academicYear: '2026-2027',
        localizedTitle: { en: 'Draft List' },
        status: 'draft',
      })
      .returning();
    const [draftItem] = await testDb.db
      .insert(schoolSupplyListItems)
      .values({
        listId: draftList.id,
        variantId: variant.id,
        localizedLabel: { en: 'Pen' },
      })
      .returning();

    const code = `SL-${suffix
      .replace(/[^A-Z0-9]/gi, '')
      .slice(0, 8)
      .toUpperCase()
      .padEnd(8, '0')}`;
    const [publishedList] = await testDb.db
      .insert(schoolSupplyLists)
      .values({
        businessPartnerId: partner.id,
        grade: 'Grade 3',
        academicYear: '2026-2027',
        localizedTitle: { en: 'Published List' },
        status: 'published',
        publicCode: code,
        publishedAt: new Date(),
      })
      .returning();
    await testDb.db.insert(schoolSupplyListItems).values({
      listId: publishedList.id,
      variantId: variant.id,
      localizedLabel: { en: 'Pen' },
    });

    await expect(
      testDb.db.transaction(async (tx) => {
        await cleanupDeletedVariantSupplyLists([variant.id], tx);
      }),
    ).rejects.toBeInstanceOf(VariantReferencedByPublishedSupplyListError);

    const [draftAfter] = await testDb.db
      .select()
      .from(schoolSupplyListItems)
      .where(eq(schoolSupplyListItems.id, draftItem.id));
    expect(draftAfter.variantId).toBe(variant.id);
  });

  it('refuses deletion when variant is default on an archived list item', async () => {
    const { partner, variant, suffix } = await seedPartnerAndVariant('arch');
    const code = `AR-${suffix
      .replace(/[^A-Z0-9]/gi, '')
      .slice(0, 8)
      .toUpperCase()
      .padEnd(8, '0')}`;
    const [archivedList] = await testDb.db
      .insert(schoolSupplyLists)
      .values({
        businessPartnerId: partner.id,
        grade: 'Grade 4',
        academicYear: '2025-2026',
        localizedTitle: { en: 'Archived List' },
        status: 'archived',
        publicCode: code,
        publishedAt: new Date(),
        archivedAt: new Date(),
      })
      .returning();
    await testDb.db.insert(schoolSupplyListItems).values({
      listId: archivedList.id,
      variantId: variant.id,
      localizedLabel: { en: 'Ruler' },
    });

    await expect(
      testDb.db.transaction(async (tx) => {
        await cleanupDeletedVariantSupplyLists([variant.id], tx);
      }),
    ).rejects.toBeInstanceOf(VariantReferencedByPublishedSupplyListError);
  });
});
