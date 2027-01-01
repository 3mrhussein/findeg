import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { bulkDeleteProducts, updateProductWithVariantsInDb } from '@findeg/db/queries';
import {
  categories,
  inventoryBalances,
  orders,
  products,
  productVariants,
  stockMovements,
  stockReservations,
  warehouses,
} from '@findeg/db/schema';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';
import { deleteUnusedVariantBalances, VariantHasInventoryHistoryError } from '@findeg/inventory';

describe('deleteUnusedVariantBalances on real PostgreSQL', () => {
  let testDb: TestDatabase;

  beforeAll(() => {
    testDb = connectToTestDatabase();
  });

  afterAll(async () => {
    await testDb.close();
  });

  async function seedDraftWithBalance() {
    const suffix = randomUUID();
    const [category] = await testDb.db
      .insert(categories)
      .values({ slug: `dvc-cat-${suffix}` })
      .returning();
    const [warehouse] = await testDb.db
      .insert(warehouses)
      .values({ code: `DVC-WH-${suffix}`, name: 'Cleanup Warehouse', isActive: true })
      .returning();
    const [product] = await testDb.db
      .insert(products)
      .values({
        slug: `dvc-prod-${suffix}`,
        localizedName: { en: 'Draft Item', ar: 'مسودة' },
        localizedDescription: { en: '', ar: '' },
        localizedLongDescription: { en: '', ar: '' },
        categoryId: category.id,
        isActive: false,
      })
      .returning();
    const [variant] = await testDb.db
      .insert(productVariants)
      .values({
        productId: product.id,
        variantKey: 'default',
        sku: `DVC-SKU-${suffix}`,
        basePrice: '10.00',
        isActive: false,
      })
      .returning();
    const [balance] = await testDb.db
      .insert(inventoryBalances)
      .values({ variantId: variant.id, warehouseId: warehouse.id, onHand: 0, reserved: 0 })
      .returning();
    return { category, warehouse, product, variant, balance };
  }

  it('deletes unused balances and allows unreferenced draft product deletion in the same transaction', async () => {
    const { product, variant } = await seedDraftWithBalance();

    await bulkDeleteProducts([product.id], deleteUnusedVariantBalances);

    expect(
      await testDb.db
        .select()
        .from(inventoryBalances)
        .where(eq(inventoryBalances.variantId, variant.id)),
    ).toEqual([]);
    expect(await testDb.db.select().from(products).where(eq(products.id, product.id))).toEqual([]);
  });

  it('deletes unused balances when removing a draft variant via updateProductWithVariantsInDb', async () => {
    const { product, variant } = await seedDraftWithBalance();

    await updateProductWithVariantsInDb(
      product.id,
      { variantsToDelete: [variant.id] },
      deleteUnusedVariantBalances,
    );

    expect(
      await testDb.db
        .select()
        .from(inventoryBalances)
        .where(eq(inventoryBalances.variantId, variant.id)),
    ).toEqual([]);
    expect(
      await testDb.db.select().from(productVariants).where(eq(productVariants.id, variant.id)),
    ).toEqual([]);
  });

  it('refuses deletion and preserves balances when stock movements reference the variant', async () => {
    const { product, variant, warehouse } = await seedDraftWithBalance();
    await testDb.db.insert(stockMovements).values({
      variantId: variant.id,
      warehouseId: warehouse.id,
      movementType: 'receipt',
      quantity: 5,
      referenceType: 'manual',
    });

    await expect(
      bulkDeleteProducts([product.id], deleteUnusedVariantBalances),
    ).rejects.toBeInstanceOf(VariantHasInventoryHistoryError);

    expect(
      await testDb.db
        .select()
        .from(inventoryBalances)
        .where(eq(inventoryBalances.variantId, variant.id)),
    ).toHaveLength(1);
    expect(await testDb.db.select().from(products).where(eq(products.id, product.id))).toHaveLength(
      1,
    );
  });

  it('refuses deletion and preserves balances when stock reservations reference the variant', async () => {
    const { product, variant, warehouse } = await seedDraftWithBalance();
    const [order] = await testDb.db
      .insert(orders)
      .values({
        guestEmail: 'dvc@example.com',
        subtotal: '10.00',
        shippingCost: '0.00',
        totalAmount: '10.00',
      })
      .returning();
    await testDb.db.insert(stockReservations).values({
      orderId: order.id,
      variantId: variant.id,
      warehouseId: warehouse.id,
      quantity: 1,
    });

    await expect(
      testDb.db.transaction((tx) => deleteUnusedVariantBalances(tx, [variant.id])),
    ).rejects.toBeInstanceOf(VariantHasInventoryHistoryError);

    expect(
      await testDb.db
        .select()
        .from(inventoryBalances)
        .where(eq(inventoryBalances.variantId, variant.id)),
    ).toHaveLength(1);
    expect(await testDb.db.select().from(products).where(eq(products.id, product.id))).toHaveLength(
      1,
    );
  });
});
