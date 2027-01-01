import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { categories, products, productVariants } from '@findeg/db/schema/catalog';
import { users } from '@findeg/db/schema/identity';
import {
  inventoryBalances,
  stockMovements,
  stockReservations,
  warehouses,
} from '@findeg/db/schema/inventory';
import { checkoutIdempotency, orders } from '@findeg/db/schema/orders';
import { businessPartners } from '@findeg/db/schema/partners';
import { auditLog, outbox } from '@findeg/db/schema/platform';
import { schoolSupplyListItems, schoolSupplyLists } from '@findeg/db/schema/school-lists';
import { PERMISSION_CODES } from '@findeg/db/types';
import {
  createCheckoutService,
  createOrders,
  ORDER_CONFIRMED_KIND,
  orderConfirmedId,
  type OrderStaffActor,
} from '@findeg/orders';
import { outbox as platformOutbox } from '@findeg/platform';
import {
  connectToTestDatabase,
  runConcurrently,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';

const validAddress = {
  fullName: 'Ahmed Hassan',
  phone: '01012345678',
  city: 'Cairo',
  area: 'Nasr City',
  street: 'Abbas El Akkad',
  building: '15',
};

describe('Confirm order reservation, acceptance DB-diff, and concurrency on real Postgres', () => {
  let testDb: TestDatabase;
  let writer: OrderStaffActor;
  let sequence = 0;

  const checkout = createCheckoutService({
    quoteSecret: 'test-checkout-quote-secret-at-least-32-chars',
    enqueue: async (tx, id, kind, payload) => {
      await platformOutbox.enqueue(tx, { id, kind, payload });
    },
  });

  beforeAll(async () => {
    testDb = connectToTestDatabase();
    const inserted = await testDb.db
      .insert(users)
      .values({
        email: `confirm-staff-${randomUUID().slice(0, 8)}@example.com`,
        portalRole: 'staff',
      })
      .returning();
    const staff = inserted.at(0);
    if (!staff) throw new Error('Failed to seed staff user');
    writer = {
      kind: 'staff',
      userId: staff.id,
      permissionCodes: [PERMISSION_CODES.ADMIN_ORDERS_WRITE],
    };
  });

  afterAll(async () => testDb.close());

  async function seedVariantWithStock(onHand: number, price = '25.00') {
    sequence += 1;
    const categoryRows = await testDb.db
      .insert(categories)
      .values({
        slug: `cor-category-${String(sequence)}-${randomUUID().slice(0, 6)}`,
        localizedName: { en: 'Notebooks', ar: 'كشاكيل' },
      })
      .returning();
    const category = categoryRows.at(0);
    if (!category) throw new Error('Failed to seed category');

    const productRows = await testDb.db
      .insert(products)
      .values({
        slug: `cor-product-${String(sequence)}-${randomUUID().slice(0, 6)}`,
        localizedName: { en: 'Notebook', ar: 'كشكول' },
        localizedDescription: { en: 'Notebook desc', ar: 'وصف كشكول' },
        localizedLongDescription: { en: '', ar: '' },
        taxCategory: 'standard',
        categoryId: category.id,
      })
      .returning();
    const product = productRows.at(0);
    if (!product) throw new Error('Failed to seed product');

    const variantRows = await testDb.db
      .insert(productVariants)
      .values({
        productId: product.id,
        variantKey: 'default',
        sku: `COR-${String(sequence)}-${randomUUID().slice(0, 6)}`,
        basePrice: price,
        localizedLabel: { en: 'Default' },
      })
      .returning();
    const variant = variantRows.at(0);
    if (!variant) throw new Error('Failed to seed variant');

    const warehouseRows = await testDb.db
      .insert(warehouses)
      .values({
        code: `cor-wh-${String(sequence)}-${randomUUID().slice(0, 6)}`,
        name: 'Main',
        isActive: true,
      })
      .returning();
    const warehouse = warehouseRows.at(0);
    if (!warehouse) throw new Error('Failed to seed warehouse');

    await testDb.db.insert(inventoryBalances).values({
      variantId: variant.id,
      warehouseId: warehouse.id,
      onHand,
      reserved: 0,
    });

    return {
      categoryId: category.id,
      productId: product.id,
      variantId: variant.id,
      warehouseId: warehouse.id,
    };
  }

  async function seedPublishedList(variantId: number) {
    sequence += 1;
    const publicCode = randomUUID().replaceAll('-', '');
    const partnerRows = await testDb.db
      .insert(businessPartners)
      .values({
        code: `cor-school-${String(sequence)}-${randomUUID().slice(0, 6)}`,
        nameEn: 'Test School',
        nameAr: 'مدرسة الاختبار',
      })
      .returning();
    const partner = partnerRows.at(0);
    if (!partner) throw new Error('Failed to seed business partner');

    const draftRows = await testDb.db
      .insert(schoolSupplyLists)
      .values({
        businessPartnerId: partner.id,
        grade: 'Grade 1',
        academicYear: '2026/2027',
        localizedTitle: { en: 'Grade 1 supplies' },
      })
      .returning();
    const draft = draftRows.at(0);
    if (!draft) throw new Error('Failed to seed supply list');

    const itemRows = await testDb.db
      .insert(schoolSupplyListItems)
      .values({
        listId: draft.id,
        variantId,
        exactItem: true,
        required: true,
        quantity: 1,
        localizedLabel: { en: 'Supply 1' },
        sortOrder: 0,
        productNameEnSnapshot: 'Supply 1',
        skuSnapshot: `COR-LIST-${String(sequence)}`,
      })
      .returning();
    const item = itemRows.at(0);
    if (!item) throw new Error('Failed to seed supply list item');

    await testDb.db
      .update(schoolSupplyLists)
      .set({
        status: 'published',
        publicCode,
        publishedAt: new Date('2026-10-01T00:00:00.000Z'),
      })
      .where(eq(schoolSupplyLists.id, draft.id));

    return { listId: draft.id, listItemId: item.id, publicCode };
  }

  async function snapshotInventoryTables() {
    const [wh, bal, mov, res] = await Promise.all([
      testDb.sql`select * from inventory.warehouses order by id`,
      testDb.sql`select * from inventory.inventory_balances order by id`,
      testDb.sql`select * from inventory.stock_movements order by id`,
      testDb.sql`select * from inventory.stock_reservations order by id`,
    ]);
    return { wh, bal, mov, res };
  }

  async function snapshotAllTableCounts() {
    const tables = await testDb.sql<{ tableSchema: string; tableName: string }[]>`
      select table_schema as "tableSchema", table_name as "tableName"
      from information_schema.tables
      where table_type = 'BASE TABLE'
        and table_schema in ('platform', 'identity', 'catalog', 'partners', 'school_lists', 'pricing', 'orders', 'inventory', 'payments')
      order by table_schema, table_name
    `;
    const entries: Array<[string, number]> = [];
    for (const { tableSchema, tableName } of tables) {
      const rows = await testDb.sql<{ count: string }[]>`
        select count(*)::text as count from ${testDb.sql(tableSchema)}.${testDb.sql(tableName)}
      `;
      entries.push([`${tableSchema}.${tableName}`, Number(rows.at(0)?.count ?? 0)]);
    }
    return Object.fromEntries(entries);
  }

  async function acceptCartOrder(variantId: number, quantity: number) {
    sequence += 1;
    const lines = [{ variantId, quantity }];
    const quote = await checkout.validate({ source: 'cart', lines });
    if (!quote.success) throw new Error(`Quote failed: ${quote.error.message}`);
    return checkout.accept(
      {
        source: 'cart',
        lines,
        confirmation: quote.data.confirmation,
        quoteToken: quote.data.quoteToken,
        paymentMethod: 'cod',
        guestEmail: `cor-cart-${String(sequence)}@example.com`,
        address: validAddress,
      },
      { idempotencyKey: `cor-cart-${String(sequence)}-${randomUUID().slice(0, 6)}` },
    );
  }

  it('writes zero inventory.* rows on cart and school-list acceptance and refuses short orders with ORDERS_INSUFFICIENT_STOCK', async () => {
    const item = await seedVariantWithStock(3);
    const list = await seedPublishedList(item.variantId);

    const beforeCart = await snapshotInventoryTables();
    const cartAccepted = await acceptCartOrder(item.variantId, 2);
    expect(cartAccepted.success).toBe(true);
    expect(await snapshotInventoryTables()).toEqual(beforeCart);

    const listLines = [{ listItemId: list.listItemId, variantId: item.variantId, quantity: 2 }];
    const listQuote = await checkout.validate({
      source: 'list',
      publicCode: list.publicCode,
      lines: listLines,
    });
    if (!listQuote.success) throw new Error(`List quote failed: ${listQuote.error.message}`);

    const beforeList = await snapshotInventoryTables();
    const listAccepted = await checkout.accept(
      {
        source: 'list',
        publicCode: list.publicCode,
        lines: listLines,
        confirmation: listQuote.data.confirmation,
        quoteToken: listQuote.data.quoteToken,
        paymentMethod: 'cod',
        guestEmail: `cor-list-${String(++sequence)}@example.com`,
        address: validAddress,
      },
      { idempotencyKey: `cor-list-${String(sequence)}-${randomUUID().slice(0, 6)}` },
    );
    expect(listAccepted.success).toBe(true);
    expect(await snapshotInventoryTables()).toEqual(beforeList);

    const shortKey = `cor-short-${String(++sequence)}`;
    const shortCartQuote = await checkout.validate({
      source: 'cart',
      lines: [{ variantId: item.variantId, quantity: 4 }],
    });
    if (!shortCartQuote.success) throw new Error('Short cart quote failed');
    const shortCart = await checkout.accept(
      {
        source: 'cart',
        lines: [{ variantId: item.variantId, quantity: 4 }],
        confirmation: shortCartQuote.data.confirmation,
        quoteToken: shortCartQuote.data.quoteToken,
        paymentMethod: 'cod',
        guestEmail: `cor-short-cart-${String(sequence)}@example.com`,
        address: validAddress,
      },
      { idempotencyKey: shortKey },
    );
    expect(shortCart).toMatchObject({
      success: false,
      status: 409,
      error: {
        code: 'ORDERS_INSUFFICIENT_STOCK',
        shortfalls: [{ variantId: item.variantId, requested: 4, available: 3 }],
      },
    });
    expect(
      await testDb.db
        .select()
        .from(checkoutIdempotency)
        .where(eq(checkoutIdempotency.key, shortKey)),
    ).toEqual([]);

    const shortListKey = `cor-short-list-${String(++sequence)}`;
    const shortListLines = [
      { listItemId: list.listItemId, variantId: item.variantId, quantity: 4 },
    ];
    const shortListQuote = await checkout.validate({
      source: 'list',
      publicCode: list.publicCode,
      lines: shortListLines,
    });
    if (!shortListQuote.success) throw new Error('Short list quote failed');
    const shortList = await checkout.accept(
      {
        source: 'list',
        publicCode: list.publicCode,
        lines: shortListLines,
        confirmation: shortListQuote.data.confirmation,
        quoteToken: shortListQuote.data.quoteToken,
        paymentMethod: 'cod',
        guestEmail: `cor-short-list-${String(sequence)}@example.com`,
        address: validAddress,
      },
      { idempotencyKey: shortListKey },
    );
    expect(shortList).toMatchObject({
      success: false,
      status: 409,
      error: {
        code: 'ORDERS_INSUFFICIENT_STOCK',
        shortfalls: [{ variantId: item.variantId, requested: 4, available: 3 }],
      },
    });
    expect(await snapshotInventoryTables()).toEqual(beforeList);
  });

  it('lets exactly one of two concurrent confirmOrder calls win the last unit and leaves loser pending with zero writes', async () => {
    const item = await seedVariantWithStock(1);
    const [first, second] = await Promise.all([
      acceptCartOrder(item.variantId, 1),
      acceptCartOrder(item.variantId, 1),
    ]);
    if (!first.success || !second.success) {
      throw new Error('Both pending orders should have been accepted before confirmation');
    }

    const [resA, resB] = await runConcurrently(
      async (sqlA) => createOrders({ db: drizzle(sqlA) }).confirmOrder(writer, first.data.order.id),
      async (sqlB) =>
        createOrders({ db: drizzle(sqlB) }).confirmOrder(writer, second.data.order.id),
    );

    const outcomes = [
      { id: first.data.order.id, result: resA },
      { id: second.data.order.id, result: resB },
    ];
    const winners = outcomes.filter((o) => o.result.ok);
    const losers = outcomes.filter((o) => !o.result.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);

    const winner = winners.at(0);
    const loser = losers.at(0);
    if (!winner || !loser) throw new Error('Expected one winner and one loser');

    expect(loser.result).toEqual({
      ok: false,
      error: {
        code: 'INVENTORY_INSUFFICIENT_STOCK',
        details: { shortfalls: [{ variantId: item.variantId, requested: 1, available: 0 }] },
      },
    });

    const winnerRows = await testDb.db.select().from(orders).where(eq(orders.id, winner.id));
    const loserRows = await testDb.db.select().from(orders).where(eq(orders.id, loser.id));
    expect(winnerRows.at(0)?.status).toBe('confirmed');
    expect(loserRows.at(0)?.status).toBe('pending');

    expect(
      await testDb.db
        .select()
        .from(stockReservations)
        .where(eq(stockReservations.orderId, winner.id)),
    ).toHaveLength(1);
    expect(
      await testDb.db
        .select()
        .from(stockReservations)
        .where(eq(stockReservations.orderId, loser.id)),
    ).toHaveLength(0);
    expect(
      await testDb.db
        .select()
        .from(stockMovements)
        .where(eq(stockMovements.referenceId, String(loser.id))),
    ).toHaveLength(0);
    const loserAudits = await testDb.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, String(loser.id)));
    expect(loserAudits.filter((entry) => entry.action !== 'order_accepted')).toHaveLength(0);
    expect(loserAudits).toEqual([
      expect.objectContaining({
        action: 'order_accepted',
        adminUserId: null,
        entityType: 'order',
        entityId: String(loser.id),
      }),
    ]);
    expect(JSON.stringify(loserAudits[0]?.newValues)).not.toMatch(
      /cor-cart-|Ahmed Hassan|01012345678|Nasr City|Abbas El Akkad/,
    );
    expect(
      await testDb.db
        .select()
        .from(outbox)
        .where(eq(outbox.id, orderConfirmedId(loser.id))),
    ).toHaveLength(0);
    expect(
      await testDb.db
        .select()
        .from(outbox)
        .where(eq(outbox.id, orderConfirmedId(winner.id))),
    ).toEqual([
      expect.objectContaining({
        id: orderConfirmedId(winner.id),
        kind: ORDER_CONFIRMED_KIND,
        payload: { orderId: winner.id },
      }),
    ]);

    const balRows = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.variantId, item.variantId));
    expect(balRows.at(0)).toMatchObject({ onHand: 1, reserved: 1 });
  });

  it('writes only declared tables on confirmOrder, treats repeat confirm as zero-write no-op, and handles cancel semantics', async () => {
    const item = await seedVariantWithStock(5);
    const accepted = await acceptCartOrder(item.variantId, 2);
    if (!accepted.success) throw new Error('Acceptance failed');
    const orderId = accepted.data.order.id;
    const ordersApi = createOrders({ db: testDb.db });

    const beforeCounts = await snapshotAllTableCounts();
    const beforeBalRows = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.variantId, item.variantId));

    const firstConfirm = await ordersApi.confirmOrder(writer, orderId);
    expect(firstConfirm).toEqual({
      ok: true,
      data: { changed: true, previousStatus: 'pending', status: 'confirmed' },
    });

    const afterCounts = await snapshotAllTableCounts();
    const changedInsertTables = Object.keys(afterCounts).filter(
      (table) => afterCounts[table] !== beforeCounts[table],
    );
    expect(changedInsertTables.sort()).toEqual([
      'inventory.stock_movements',
      'inventory.stock_reservations',
      'platform.audit_log',
      'platform.outbox',
    ]);

    const afterBalRows = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.variantId, item.variantId));
    expect(beforeBalRows.at(0)?.reserved).toBe(0);
    expect(afterBalRows.at(0)?.reserved).toBe(2);

    // Repeat confirm is a zero-write idempotent no-op
    const beforeRepeatInv = await snapshotInventoryTables();
    const repeatConfirm = await ordersApi.confirmOrder(writer, orderId);
    expect(repeatConfirm).toEqual({
      ok: true,
      data: { changed: false, previousStatus: 'confirmed', status: 'confirmed' },
    });
    expect(await snapshotAllTableCounts()).toEqual(afterCounts);
    expect(await snapshotInventoryTables()).toEqual(beforeRepeatInv);

    // changeStatus refuses confirmed
    await expect(
      ordersApi.changeStatus(writer, orderId, { status: 'confirmed' }),
    ).rejects.toThrow();

    // Cancelling confirmed releases stock
    await ordersApi.changeStatus(writer, orderId, { status: 'cancelled' });
    const releasedBal = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.variantId, item.variantId));
    expect(releasedBal.at(0)).toMatchObject({ onHand: 5, reserved: 0 });

    // Cancelling pending performs zero stock writes
    const pendingOrder = await acceptCartOrder(item.variantId, 1);
    if (!pendingOrder.success) throw new Error('Pending order acceptance failed');
    const beforePendingCancel = await snapshotInventoryTables();
    await ordersApi.changeStatus(writer, pendingOrder.data.order.id, { status: 'cancelled' });
    expect(await snapshotInventoryTables()).toEqual(beforePendingCancel);
  });
});
