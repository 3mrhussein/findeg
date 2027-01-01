import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import {
  inventoryBalances,
  orders,
  products,
  productVariants,
  stockMovements,
  stockReservations,
  warehouses,
} from '@findeg/db/schema';
import { VariantHasStockReservationsError, cleanupDeletedVariantStock } from '@findeg/inventory';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';

let testDb: TestDatabase;
const createdProductIds: number[] = [];
const createdOrderIds: number[] = [];
const createdWarehouseIds: number[] = [];

beforeAll(() => {
  testDb = connectToTestDatabase();
});

afterAll(async () => {
  if (createdOrderIds.length) {
    await testDb.db
      .delete(stockReservations)
      .where(inArray(stockReservations.orderId, createdOrderIds));
    await testDb.db.delete(orders).where(inArray(orders.id, createdOrderIds));
  }
  if (createdProductIds.length) {
    await testDb.db.delete(products).where(inArray(products.id, createdProductIds));
  }
  if (createdWarehouseIds.length) {
    await testDb.db.delete(warehouses).where(inArray(warehouses.id, createdWarehouseIds));
  }
  await testDb.close();
});

describe('cleanupDeletedVariantStock (without relying on FK actions)', () => {
  it('deletes stock balances and movements directly without deleting the variant', async () => {
    const stamp = String(Date.now());
    const [wh] = await testDb.db
      .insert(warehouses)
      .values({ code: `vc-del-${stamp}`, name: 'VC Del WH', isActive: true })
      .returning();
    createdWarehouseIds.push(wh.id);

    const [product] = await testDb.db
      .insert(products)
      .values({
        slug: `vc-del-${stamp}`,
        localizedName: { en: 'VC Del Product' },
        localizedDescription: { en: '' },
        localizedLongDescription: { en: '' },
      })
      .returning();
    createdProductIds.push(product.id);

    const [target, sibling] = await testDb.db
      .insert(productVariants)
      .values([
        { productId: product.id, variantKey: 'target', sku: `VC-T-${stamp}`, basePrice: '10' },
        { productId: product.id, variantKey: 'sibling', sku: `VC-S-${stamp}`, basePrice: '10' },
      ])
      .returning();

    await testDb.db.insert(inventoryBalances).values([
      { variantId: target.id, warehouseId: wh.id, onHand: 5, reserved: 0 },
      { variantId: sibling.id, warehouseId: wh.id, onHand: 8, reserved: 0 },
    ]);
    await testDb.db.insert(stockMovements).values([
      { variantId: target.id, warehouseId: wh.id, movementType: 'adjustment', quantity: 5 },
      { variantId: sibling.id, warehouseId: wh.id, movementType: 'adjustment', quantity: 8 },
    ]);

    await testDb.db.transaction(async (tx) => {
      await cleanupDeletedVariantStock([target.id], tx);
    });

    // Variant still exists, proving cleanup did NOT rely on ON DELETE CASCADE.
    expect(
      await testDb.db
        .select()
        .from(inventoryBalances)
        .where(eq(inventoryBalances.variantId, target.id)),
    ).toEqual([]);
    expect(
      await testDb.db.select().from(stockMovements).where(eq(stockMovements.variantId, target.id)),
    ).toEqual([]);
    expect(
      await testDb.db
        .select()
        .from(inventoryBalances)
        .where(eq(inventoryBalances.variantId, sibling.id)),
    ).toHaveLength(1);
    expect(
      await testDb.db.select().from(stockMovements).where(eq(stockMovements.variantId, sibling.id)),
    ).toHaveLength(1);
  });

  it('refuses deletion when a variant has stock reservations and changes nothing', async () => {
    const stamp = String(Date.now());
    const [wh] = await testDb.db
      .insert(warehouses)
      .values({ code: `vc-res-${stamp}`, name: 'VC Res WH', isActive: true })
      .returning();
    createdWarehouseIds.push(wh.id);

    const [product] = await testDb.db
      .insert(products)
      .values({
        slug: `vc-res-${stamp}`,
        localizedName: { en: 'VC Res Product' },
        localizedDescription: { en: '' },
        localizedLongDescription: { en: '' },
      })
      .returning();
    createdProductIds.push(product.id);

    const [clean, reserved] = await testDb.db
      .insert(productVariants)
      .values([
        { productId: product.id, variantKey: 'clean', sku: `VC-RC-${stamp}`, basePrice: '10' },
        { productId: product.id, variantKey: 'reserved', sku: `VC-RR-${stamp}`, basePrice: '10' },
      ])
      .returning();

    const [order] = await testDb.db
      .insert(orders)
      .values({
        orderReference: `VC-${stamp}`,
        subtotal: '10.00',
        totalAmount: '10.00',
      })
      .returning();
    createdOrderIds.push(order.id);

    await testDb.db.insert(inventoryBalances).values([
      { variantId: clean.id, warehouseId: wh.id, onHand: 5, reserved: 0 },
      { variantId: reserved.id, warehouseId: wh.id, onHand: 5, reserved: 2 },
    ]);
    await testDb.db.insert(stockMovements).values([
      { variantId: clean.id, warehouseId: wh.id, movementType: 'adjustment', quantity: 5 },
      { variantId: reserved.id, warehouseId: wh.id, movementType: 'adjustment', quantity: 5 },
    ]);
    await testDb.db.insert(stockReservations).values({
      orderId: order.id,
      variantId: reserved.id,
      warehouseId: wh.id,
      quantity: 2,
    });

    await expect(
      testDb.db.transaction(async (tx) => {
        await cleanupDeletedVariantStock([clean.id, reserved.id], tx);
      }),
    ).rejects.toBeInstanceOf(VariantHasStockReservationsError);

    expect(
      await testDb.db
        .select()
        .from(inventoryBalances)
        .where(inArray(inventoryBalances.variantId, [clean.id, reserved.id])),
    ).toHaveLength(2);
    expect(
      await testDb.db
        .select()
        .from(stockMovements)
        .where(inArray(stockMovements.variantId, [clean.id, reserved.id])),
    ).toHaveLength(2);
  });
});
