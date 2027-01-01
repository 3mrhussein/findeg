import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { generatePublicCode } from '@findeg/domain';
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
    // Published and archived lists are protected by the freeze_supply_list trigger.
    await testDb.db
      .delete(schoolSupplyLists)
      .where(
        and(
          inArray(schoolSupplyLists.businessPartnerId, createdPartnerIds),
          eq(schoolSupplyLists.status, 'draft'),
        ),
      );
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
    const { partner, variant } = await seedPartnerAndVariant('pub');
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

    // Insert as draft and add items before publishing to satisfy freeze_supply_list_item.
    const [publishedList] = await testDb.db
      .insert(schoolSupplyLists)
      .values({
        businessPartnerId: partner.id,
        grade: 'Grade 3',
        academicYear: '2026-2027',
        localizedTitle: { en: 'Published List' },
        status: 'draft',
      })
      .returning();
    await testDb.db.insert(schoolSupplyListItems).values({
      listId: publishedList.id,
      variantId: variant.id,
      localizedLabel: { en: 'Pen' },
    });
    await testDb.db
      .update(schoolSupplyLists)
      .set({
        status: 'published',
        publicCode: generatePublicCode((length) => randomBytes(length)),
        publishedAt: new Date(),
      })
      .where(eq(schoolSupplyLists.id, publishedList.id));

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
    const { partner, variant } = await seedPartnerAndVariant('arch');
    // Draft -> published -> archived respects both freeze triggers and check constraints.
    const [archivedList] = await testDb.db
      .insert(schoolSupplyLists)
      .values({
        businessPartnerId: partner.id,
        grade: 'Grade 4',
        academicYear: '2025-2026',
        localizedTitle: { en: 'Archived List' },
        status: 'draft',
      })
      .returning();
    await testDb.db.insert(schoolSupplyListItems).values({
      listId: archivedList.id,
      variantId: variant.id,
      localizedLabel: { en: 'Ruler' },
    });
    const publishedAt = new Date();
    await testDb.db
      .update(schoolSupplyLists)
      .set({
        status: 'published',
        publicCode: generatePublicCode((length) => randomBytes(length)),
        publishedAt,
      })
      .where(eq(schoolSupplyLists.id, archivedList.id));
    await testDb.db
      .update(schoolSupplyLists)
      .set({
        status: 'archived',
        archivedAt: new Date(),
      })
      .where(eq(schoolSupplyLists.id, archivedList.id));

    await expect(
      testDb.db.transaction(async (tx) => {
        await cleanupDeletedVariantSupplyLists([variant.id], tx);
      }),
    ).rejects.toBeInstanceOf(VariantReferencedByPublishedSupplyListError);
  });
});
