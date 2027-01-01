import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { categories, products, productVariants } from '@findeg/db/schema/catalog';
import { users } from '@findeg/db/schema/identity';
import {
  inventoryBalances,
  stockMovements,
  stockReservations,
  warehouses,
} from '@findeg/db/schema/inventory';
import { orderItems } from '@findeg/db/schema/orders';
import { PERMISSION_CODES } from '@findeg/db/types';
import { consumeOrderStock } from '@findeg/inventory';
import { createCheckoutService, createOrders, type OrderStaffActor } from '@findeg/orders';
import { outbox as platformOutbox } from '@findeg/platform';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';

const validAddress = {
  fullName: 'Sara Ali',
  phone: '01012345678',
  city: 'Cairo',
  area: 'Maadi',
  street: 'Road 9',
  building: '4',
};

describe('Pack stock conversion on real Postgres (Exit Criterion #2)', () => {
  let testDb: TestDatabase;
  let writer: OrderStaffActor;

  const checkout = createCheckoutService({
    quoteSecret: 'test-pack-quote-secret-at-least-32-characters',
    enqueue: async (tx, id, kind, payload) => {
      await platformOutbox.enqueue(tx, { id, kind, payload });
    },
  });

  beforeAll(async () => {
    testDb = connectToTestDatabase();
    const [staff] = await testDb.db
      .insert(users)
      .values({
        email: `pack-staff-${randomUUID().slice(0, 8)}@example.com`,
        portalRole: 'staff',
      })
      .returning();
    writer = {
      kind: 'staff',
      userId: staff.id,
      permissionCodes: [PERMISSION_CODES.ADMIN_ORDERS_WRITE],
    };
  });

  afterAll(async () => testDb.close());

  async function seedSingleAndPack(onHandBaseUnits: number) {
    const suffix = randomUUID().slice(0, 8);
    const [category] = await testDb.db
      .insert(categories)
      .values({
        slug: `pack-cat-${suffix}`,
        localizedName: { en: 'Pencils', ar: 'أقلام رصاص' },
      })
      .returning();
    const [product] = await testDb.db
      .insert(products)
      .values({
        slug: `pack-prod-${suffix}`,
        localizedName: { en: 'HB Pencil', ar: 'قلم رصاص' },
        localizedDescription: { en: 'Graphite HB pencil', ar: 'قلم رصاص HB' },
        localizedLongDescription: { en: '', ar: '' },
        taxCategory: 'standard',
        categoryId: category.id,
      })
      .returning();
    const [single] = await testDb.db
      .insert(productVariants)
      .values({
        productId: product.id,
        variantKey: 'single',
        sku: `PK-SGL-${suffix}`,
        localizedLabel: { en: 'Single', ar: 'فردي' },
        basePrice: '5.00',
        baseVariantId: null,
        baseUnitQuantity: 1,
        isDefault: true,
      })
      .returning();
    const [box12] = await testDb.db
      .insert(productVariants)
      .values({
        productId: product.id,
        variantKey: 'box-12',
        sku: `PK-BOX12-${suffix}`,
        localizedLabel: { en: 'Box of 12', ar: 'علبة 12' },
        basePrice: '55.00',
        baseVariantId: single.id,
        baseUnitQuantity: 12,
        isDefault: false,
      })
      .returning();
    const [warehouse] = await testDb.db
      .insert(warehouses)
      .values({ code: `PK-WH-${suffix}`, name: 'Pack Warehouse', isActive: true })
      .returning();
    await testDb.db.insert(inventoryBalances).values({
      variantId: single.id,
      warehouseId: warehouse.id,
      onHand: onHandBaseUnits,
      reserved: 0,
    });
    return { product, single, box12, warehouse };
  }

  async function acceptCart(lines: Array<{ variantId: number; quantity: number }>) {
    const quoteRes = await checkout.validate({ source: 'cart', lines });
    if (!quoteRes.success) throw new Error(`validate failed: ${quoteRes.error.code}`);
    return checkout.accept(
      {
        source: 'cart',
        lines,
        paymentMethod: 'cod',
        address: validAddress,
        confirmation: quoteRes.data.confirmation,
        quoteToken: quoteRes.data.quoteToken,
        guestEmail: `buyer-${randomUUID().slice(0, 6)}@example.com`,
      },
      { idempotencyKey: `pk-idem-${randomUUID()}` },
    );
  }

  it('freezes stockVariantId/unitsPerItem and reserves & consumes 12 base units for a 12-unit pack', async () => {
    const { single, box12, warehouse } = await seedSingleAndPack(20);
    const accepted = await acceptCart([{ variantId: box12.id, quantity: 1 }]);
    expect(accepted.success).toBe(true);
    if (!accepted.success) return;

    const orderId = accepted.data.order.id;
    const savedItems = await testDb.db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId));
    expect(savedItems).toHaveLength(1);
    expect(savedItems[0]?.variantId).toBe(box12.id);
    expect(savedItems[0]?.stockVariantId).toBe(single.id);
    expect(savedItems[0]?.unitsPerItem).toBe(12);

    // Zero inventory writes at acceptance
    expect(
      await testDb.db
        .select()
        .from(stockReservations)
        .where(eq(stockReservations.orderId, orderId)),
    ).toEqual([]);

    const ordersApi = createOrders({ db: testDb.db });
    const confirmed = await ordersApi.confirmOrder(writer, orderId);
    expect(confirmed).toEqual({
      ok: true,
      data: { changed: true, previousStatus: 'pending', status: 'confirmed' },
    });

    const [afterReserve] = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.variantId, single.id));
    expect(afterReserve.onHand).toBe(20);
    expect(afterReserve.reserved).toBe(12);

    const [reservation] = await testDb.db
      .select()
      .from(stockReservations)
      .where(eq(stockReservations.orderId, orderId));
    expect(reservation.variantId).toBe(single.id);
    expect(reservation.warehouseId).toBe(warehouse.id);
    expect(reservation.quantity).toBe(12);

    // Deliver -> consume 12 base units
    expect(await testDb.db.transaction((tx) => consumeOrderStock(orderId, tx))).toBe(true);
    const [afterConsume] = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.variantId, single.id));
    expect(afterConsume.onHand).toBe(8);
    expect(afterConsume.reserved).toBe(0);
    const movements = await testDb.db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.variantId, single.id));
    expect(movements.map((m) => [m.movementType, m.quantity])).toEqual([
      ['reserve', 12],
      ['consume', -12],
    ]);
  });

  it('requires 17 base units for 1 box of 12 + 5 singles, refuses shortage naming both lines at acceptance and confirmOrder', async () => {
    const { single, box12, warehouse } = await seedSingleAndPack(16);
    const mixed = [
      { variantId: box12.id, quantity: 1 },
      { variantId: single.id, quantity: 5 },
    ];

    // 16 < 17 -> refused at acceptance naming both lines
    const rejected = await acceptCart(mixed);
    expect(rejected).toMatchObject({
      success: false,
      status: 409,
      error: {
        code: 'ORDERS_INSUFFICIENT_STOCK',
        shortfalls: [
          { variantId: box12.id, requested: 17, available: 16 },
          { variantId: single.id, requested: 17, available: 16 },
        ],
      },
    });

    // Raise stock to 17 -> acceptance succeeds
    await testDb.db
      .update(inventoryBalances)
      .set({ onHand: 17 })
      .where(eq(inventoryBalances.variantId, single.id));
    const accepted = await acceptCart(mixed);
    expect(accepted.success).toBe(true);
    if (!accepted.success) return;

    // Stock drops to 16 before confirmation -> confirmOrder refuses with zero writes naming both lines
    await testDb.db
      .update(inventoryBalances)
      .set({ onHand: 16 })
      .where(eq(inventoryBalances.variantId, single.id));
    const ordersApi = createOrders({ db: testDb.db });
    const refusedConfirm = await ordersApi.confirmOrder(writer, accepted.data.order.id);
    expect(refusedConfirm).toMatchObject({
      ok: false,
      error: {
        code: 'INVENTORY_INSUFFICIENT_STOCK',
        details: {
          shortfalls: [
            { variantId: box12.id, requested: 17, available: 16 },
            { variantId: single.id, requested: 17, available: 16 },
          ],
        },
      },
    });
    expect(
      await testDb.db
        .select()
        .from(stockReservations)
        .where(eq(stockReservations.orderId, accepted.data.order.id)),
    ).toEqual([]);

    // Raise stock back to 17 -> confirmOrder reserves exactly 17 base units on single
    await testDb.db
      .update(inventoryBalances)
      .set({ onHand: 17 })
      .where(eq(inventoryBalances.variantId, single.id));
    const confirmed = await ordersApi.confirmOrder(writer, accepted.data.order.id);
    expect(confirmed.ok).toBe(true);
    const [bal] = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.warehouseId, warehouse.id));
    expect(bal.onHand).toBe(17);
    expect(bal.reserved).toBe(17);
  });
});
