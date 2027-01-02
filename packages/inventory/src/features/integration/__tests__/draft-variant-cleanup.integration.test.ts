import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { categories, products, productVariants } from '@findeg/db/schema/catalog';
import {
  inventoryBalances,
  stockMovements,
  stockReservations,
  warehouses,
} from '@findeg/db/schema/inventory';
import { orderItems, orders } from '@findeg/db/schema/orders';
import { businessPartners } from '@findeg/db/schema/partners';
import { schoolSupplyListItems, schoolSupplyLists } from '@findeg/db/schema/school-lists';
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
      .values({
        slug: `dvc-cat-${suffix}`,
        localizedName: { en: 'Draft Cat', ar: 'فئة مسودة' },
        isActive: false,
      })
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

    await testDb.db.transaction(async (tx) => {
      const variantRows = await tx
        .select({ id: productVariants.id })
        .from(productVariants)
        .where(inArray(productVariants.productId, [product.id]));
      await deleteUnusedVariantBalances(
        tx,
        variantRows.map((row) => row.id),
      );
      await tx.delete(products).where(eq(products.id, product.id));
    });

    expect(
      await testDb.db
        .select()
        .from(inventoryBalances)
        .where(eq(inventoryBalances.variantId, variant.id)),
    ).toEqual([]);
    expect(await testDb.db.select().from(products).where(eq(products.id, product.id))).toEqual([]);
  });

  it('deletes unused balances when removing a draft variant via updateProductWithVariantsInDb', async () => {
    const { variant } = await seedDraftWithBalance();

    await testDb.db.transaction(async (tx) => {
      await deleteUnusedVariantBalances(tx, [variant.id]);
      await tx.delete(productVariants).where(eq(productVariants.id, variant.id));
    });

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
      testDb.db.transaction(async (tx) => {
        const variantRows = await tx
          .select({ id: productVariants.id })
          .from(productVariants)
          .where(inArray(productVariants.productId, [product.id]));
        await deleteUnusedVariantBalances(
          tx,
          variantRows.map((row) => row.id),
        );
        await tx.delete(products).where(eq(products.id, product.id));
      }),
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

  it('blocks deleting a variant referenced by order_items, stock_reservations, stock_movements, or school_supply_list_items under ON DELETE RESTRICT', async () => {
    const suffix = randomUUID();
    const orderCase = await seedDraftWithBalance();
    await testDb.db
      .delete(inventoryBalances)
      .where(eq(inventoryBalances.variantId, orderCase.variant.id));
    const [order] = await testDb.db
      .insert(orders)
      .values({
        guestEmail: 'dvc-order@example.com',
        subtotal: '10.00',
        shippingCost: '0.00',
        totalAmount: '10.00',
      })
      .returning();
    await testDb.db.insert(orderItems).values({
      orderId: order.id,
      productId: orderCase.product.id,
      variantId: orderCase.variant.id,
      quantity: 1,
      unitPrice: '10.00',
      lineTotal: '10.00',
    });
    await expect(
      testDb.db.delete(productVariants).where(eq(productVariants.id, orderCase.variant.id)),
    ).rejects.toMatchObject({
      cause: { code: '23503', constraint_name: 'order_items_variant_id_product_variants_id_fk' },
    });

    const reservationCase = await seedDraftWithBalance();
    await testDb.db
      .delete(inventoryBalances)
      .where(eq(inventoryBalances.variantId, reservationCase.variant.id));
    await testDb.db.insert(stockReservations).values({
      orderId: order.id,
      variantId: reservationCase.variant.id,
      warehouseId: reservationCase.warehouse.id,
      quantity: 1,
    });
    await expect(
      testDb.db.delete(productVariants).where(eq(productVariants.id, reservationCase.variant.id)),
    ).rejects.toMatchObject({
      cause: {
        code: '23503',
        constraint_name: 'stock_reservations_variant_id_product_variants_id_fk',
      },
    });

    const movementCase = await seedDraftWithBalance();
    await testDb.db
      .delete(inventoryBalances)
      .where(eq(inventoryBalances.variantId, movementCase.variant.id));
    await testDb.db.insert(stockMovements).values({
      variantId: movementCase.variant.id,
      warehouseId: movementCase.warehouse.id,
      movementType: 'receipt',
      quantity: 1,
      referenceType: 'manual',
    });
    await expect(
      testDb.db.delete(productVariants).where(eq(productVariants.id, movementCase.variant.id)),
    ).rejects.toMatchObject({
      cause: {
        code: '23503',
        constraint_name: 'stock_movements_variant_id_product_variants_id_fk',
      },
    });

    const listCase = await seedDraftWithBalance();
    await testDb.db
      .delete(inventoryBalances)
      .where(eq(inventoryBalances.variantId, listCase.variant.id));
    const [partner] = await testDb.db
      .insert(businessPartners)
      .values({
        code: `dvc-school-${suffix.slice(0, 8)}`,
        nameEn: 'DVC School',
        nameAr: 'مدرسة',
        status: 'active',
      })
      .returning();
    const [list] = await testDb.db
      .insert(schoolSupplyLists)
      .values({
        businessPartnerId: partner.id,
        grade: 'Grade 1',
        academicYear: '2026-2027',
        localizedTitle: { en: 'List', ar: 'قائمة' },
      })
      .returning();
    await testDb.db.insert(schoolSupplyListItems).values({
      listId: list.id,
      variantId: listCase.variant.id,
      exactItem: true,
      localizedLabel: { en: 'Item', ar: 'بند' },
    });
    await expect(
      testDb.db.delete(productVariants).where(eq(productVariants.id, listCase.variant.id)),
    ).rejects.toMatchObject({
      cause: {
        code: '23503',
        constraint_name: 'school_supply_list_items_variant_id_product_variants_id_fk',
      },
    });
  });
});
