import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { categories, products, productVariants } from '@findeg/db/schema/catalog';
import { users } from '@findeg/db/schema/identity';
import { inventoryBalances, stockMovements, warehouses } from '@findeg/db/schema/inventory';
import { orders } from '@findeg/db/schema/orders';
import { outbox } from '@findeg/db/schema/platform';
import { createCheckoutService as createOrderCheckoutService } from '@findeg/orders';
import { enqueue } from '../index';
import { createOutbox, retryOutbox, type EmailProvider, type OutgoingEmail } from '../index';
import {
  InvalidOrderStatusTransitionError,
  createOrders,
  type OrderStaffActor,
} from '@findeg/orders';
import { connectToTestDatabase, type TestDatabase } from '../../../../../configs/vitest/postgres';

describe('transitionOrderStatus on real Postgres', () => {
  let testDb: TestDatabase;
  let sequence = 0;
  let writer: OrderStaffActor;
  const transitionOrderStatus = (
    id: number,
    update: Parameters<ReturnType<typeof createOrders>['changeStatus']>[2],
  ) => createOrders({ db: testDb.db }).changeStatus(writer, id, update);
  const confirmOrder = async (id: number, actor: OrderStaffActor = writer) => {
    const result = await createOrders({ db: testDb.db }).confirmOrder(actor, id);
    if (!result.ok) throw new Error(`Confirm failed: ${result.error.code}`);
    return result.data;
  };
  const checkout = createOrderCheckoutService({
    enqueue,
    quoteSecret: 'test-checkout-quote-secret-at-least-32-chars',
  });

  beforeAll(async () => {
    testDb = connectToTestDatabase();
    const [staff] = await testDb.db
      .insert(users)
      .values({ email: 'transition-writer@example.com', portalRole: 'staff' })
      .returning();
    writer = { kind: 'staff', userId: staff.id, activeRoleIds: ['system_admin'] };
  });
  afterAll(async () => testDb.close());

  async function acceptOrder(quantity = 2) {
    sequence += 1;
    const [category] = await testDb.db
      .insert(categories)
      .values({
        slug: `transition-category-${sequence}`,
        localizedName: { en: 'Notebooks', ar: 'كشاكيل' },
      })
      .returning();
    const [product] = await testDb.db
      .insert(products)
      .values({
        slug: `transition-product-${sequence}`,
        localizedName: { en: 'Notebook', ar: 'كشكول' },
        localizedDescription: { en: 'Notebook desc', ar: 'وصف كشكول' },
        localizedLongDescription: { en: '', ar: '' },
        taxCategory: 'standard',
        categoryId: category.id,
      })
      .returning();
    const [variant] = await testDb.db
      .insert(productVariants)
      .values({
        productId: product.id,
        variantKey: 'default',
        sku: `TRANSITION-${sequence}`,
        basePrice: '25.00',
        localizedLabel: { en: 'Default' },
      })
      .returning();
    const [warehouse] = await testDb.db
      .insert(warehouses)
      .values({ code: `transition-warehouse-${sequence}`, name: 'Cairo Main' })
      .returning();
    await testDb.db.insert(inventoryBalances).values({
      variantId: variant.id,
      warehouseId: warehouse.id,
      onHand: 10,
    });

    const lines = [{ variantId: variant.id, quantity }];
    const quote = await checkout.validate({ source: 'cart', lines });
    if (!quote.success) throw new Error(`Quote failed: ${quote.error.message}`);
    const accepted = await checkout.accept(
      {
        source: 'cart',
        lines,
        confirmation: quote.data.confirmation,
        quoteToken: quote.data.quoteToken,
        paymentMethod: 'cod',
        guestEmail: `transition-${sequence}@example.com`,
        address: {
          fullName: 'Ahmed Hassan',
          phone: '01012345678',
          city: 'Cairo',
          area: 'Nasr City',
          street: 'Abbas El Akkad',
          building: '15',
        },
      },
      { idempotencyKey: `transition-${sequence}` },
    );
    if (!accepted.success) throw new Error(`Acceptance failed: ${accepted.error.message}`);

    return {
      orderId: accepted.data.order.id,
      orderReference: accepted.data.order.orderReference,
      variantId: variant.id,
      warehouseId: warehouse.id,
    };
  }

  async function stockEffect(orderId: number, variantId: number) {
    const [balance] = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.variantId, variantId));
    const movements = await testDb.db
      .select({ movementType: stockMovements.movementType })
      .from(stockMovements)
      .where(eq(stockMovements.referenceId, String(orderId)));
    return { balance, movementTypes: movements.map((movement) => movement.movementType).sort() };
  }

  it('rejects an invalid transition and lists the allowed targets', async () => {
    const { orderId } = await acceptOrder();

    await expect(transitionOrderStatus(orderId, { status: 'delivered' })).rejects.toEqual(
      expect.objectContaining<Partial<InvalidOrderStatusTransitionError>>({
        from: 'pending',
        to: 'delivered',
        allowedTargets: ['confirmed', 'cancelled'],
      }),
    );
  });

  it('delivering consumes the reservation exactly once', async () => {
    const { orderId, variantId } = await acceptOrder(2);

    await confirmOrder(orderId);
    await transitionOrderStatus(orderId, { status: 'processing' });
    await transitionOrderStatus(orderId, { status: 'shipped' });
    expect(await transitionOrderStatus(orderId, { status: 'delivered' })).toMatchObject({
      changed: true,
      previousStatus: 'shipped',
      status: 'delivered',
    });
    expect(await transitionOrderStatus(orderId, { status: 'delivered' })).toMatchObject({
      changed: false,
      previousStatus: 'delivered',
      status: 'delivered',
    });

    const [order] = await testDb.db.select().from(orders).where(eq(orders.id, orderId));
    const [balance] = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.variantId, variantId));
    const movements = await testDb.db
      .select({ movementType: stockMovements.movementType })
      .from(stockMovements)
      .where(eq(stockMovements.referenceId, String(orderId)));

    expect(order.status).toBe('delivered');
    expect(balance).toMatchObject({ onHand: 8, reserved: 0 });
    expect(movements.map((movement) => movement.movementType).sort()).toEqual([
      'consume',
      'reserve',
    ]);
  });

  it('cancelling a pending order has zero stock effect and cancelling after confirmation releases once', async () => {
    const pending = await acceptOrder(3);

    expect(await transitionOrderStatus(pending.orderId, { status: 'cancelled' })).toMatchObject({
      changed: true,
      previousStatus: 'pending',
      status: 'cancelled',
    });
    expect(await transitionOrderStatus(pending.orderId, { status: 'cancelled' })).toMatchObject({
      changed: false,
    });
    expect(await stockEffect(pending.orderId, pending.variantId)).toMatchObject({
      balance: { onHand: 10, reserved: 0 },
      movementTypes: [],
    });

    const confirmed = await acceptOrder(3);
    await confirmOrder(confirmed.orderId);
    expect(await transitionOrderStatus(confirmed.orderId, { status: 'cancelled' })).toMatchObject({
      changed: true,
      previousStatus: 'confirmed',
      status: 'cancelled',
    });
    expect(await transitionOrderStatus(confirmed.orderId, { status: 'cancelled' })).toMatchObject({
      changed: false,
    });
    expect(await stockEffect(confirmed.orderId, confirmed.variantId)).toMatchObject({
      balance: { onHand: 10, reserved: 0 },
      movementTypes: ['release', 'reserve'],
    });
  });

  it('is idempotent per order and transition, even when repeated concurrently', async () => {
    const { orderId, variantId } = await acceptOrder(2);
    await confirmOrder(orderId);
    await transitionOrderStatus(orderId, { status: 'processing' });
    await transitionOrderStatus(orderId, { status: 'shipped' });

    const results = await Promise.all([
      transitionOrderStatus(orderId, { status: 'delivered', adminNotes: 'first' }),
      transitionOrderStatus(orderId, { status: 'delivered', adminNotes: 'second' }),
      transitionOrderStatus(orderId, { status: 'delivered', adminNotes: 'third' }),
    ]);
    expect(results.filter((result) => result.changed)).toHaveLength(1);

    const repeat = await transitionOrderStatus(orderId, {
      status: 'delivered',
      adminNotes: 'late repeat',
    });
    expect(repeat.changed).toBe(false);

    const [order] = await testDb.db.select().from(orders).where(eq(orders.id, orderId));
    const [balance] = await testDb.db
      .select()
      .from(inventoryBalances)
      .where(eq(inventoryBalances.variantId, variantId));
    const movements = await testDb.db
      .select({ movementType: stockMovements.movementType })
      .from(stockMovements)
      .where(eq(stockMovements.referenceId, String(orderId)));

    expect(order.adminNotes).not.toBe('late repeat');
    expect(balance).toMatchObject({ onHand: 8, reserved: 0 });
    expect(movements.filter((movement) => movement.movementType === 'consume')).toHaveLength(1);
  });

  it.each([
    ['processing', ['confirmed', 'processing']],
    ['shipped', ['confirmed', 'processing', 'shipped']],
  ] as const)('refuses to refund a %s Order before delivery', async (from, path) => {
    const { orderId } = await acceptOrder();
    for (const step of path) {
      if (step === 'confirmed') await confirmOrder(orderId);
      else await transitionOrderStatus(orderId, { status: step });
    }

    const refund = transitionOrderStatus(orderId, { status: 'refunded' });
    await expect(refund).rejects.toBeInstanceOf(InvalidOrderStatusTransitionError);
    await expect(refund).rejects.toEqual(
      expect.objectContaining<Partial<InvalidOrderStatusTransitionError>>({
        from,
        to: 'refunded',
        allowedTargets: expect.not.arrayContaining(['refunded']),
      }),
    );
    const [order] = await testDb.db.select().from(orders).where(eq(orders.id, orderId));
    expect(order.status).toBe(from);
  });

  it('refuses shipped cancellation until Staff assert the parcel is back', async () => {
    const { orderId, variantId } = await acceptOrder();
    await confirmOrder(orderId);
    for (const status of ['processing', 'shipped'] as const)
      await transitionOrderStatus(orderId, { status });
    const api = createOrders({ db: testDb.db });
    const before = await api.detail(orderId);
    const stockBefore = await stockEffect(orderId, variantId);
    await expect(transitionOrderStatus(orderId, { status: 'cancelled' })).rejects.toBeInstanceOf(
      InvalidOrderStatusTransitionError,
    );
    expect(await api.detail(orderId)).toEqual(before);
    expect(await stockEffect(orderId, variantId)).toEqual(stockBefore);
  });

  it('cancelling a shipped Order releases the reservation exactly once', async () => {
    const { orderId, variantId } = await acceptOrder(2);
    await confirmOrder(orderId);
    await transitionOrderStatus(orderId, { status: 'processing' });
    await transitionOrderStatus(orderId, { status: 'shipped' });

    expect(
      await transitionOrderStatus(orderId, { status: 'cancelled', parcelBackInWarehouse: true }),
    ).toMatchObject({
      changed: true,
      previousStatus: 'shipped',
      status: 'cancelled',
    });
    expect(
      await transitionOrderStatus(orderId, { status: 'cancelled', parcelBackInWarehouse: true }),
    ).toMatchObject({
      changed: false,
    });

    const { balance, movementTypes } = await stockEffect(orderId, variantId);

    expect(balance).toMatchObject({ onHand: 10, reserved: 0 });
    expect(movementTypes).toEqual(['release', 'reserve']);
  });

  it('refunding a delivered Order has no automatic stock effect', async () => {
    const { orderId, variantId } = await acceptOrder(2);
    await confirmOrder(orderId);
    for (const step of ['processing', 'shipped', 'delivered'] as const) {
      await transitionOrderStatus(orderId, { status: step });
    }

    await createOrders({ db: testDb.db }).changePaymentStatus(writer, orderId, 'paid');
    expect(await createOrders({ db: testDb.db }).refund(writer, orderId)).toMatchObject({
      changed: true,
      previousStatus: 'delivered',
      status: 'refunded',
    });

    const { balance, movementTypes } = await stockEffect(orderId, variantId);

    expect(balance).toMatchObject({ onHand: 8, reserved: 0 });
    expect(movementTypes).toEqual(['consume', 'reserve']);
  });

  it('routes Admin confirmation through confirmOrder and retains the audit log', async () => {
    const { orderId } = await acceptOrder();
    const ordersApi = createOrders({ db: testDb.db });
    const [admin] = await testDb.db
      .insert(users)
      .values({ email: `transition-admin-${orderId}@example.com`, portalRole: 'staff' })
      .returning();
    const systemAdministrator = {
      kind: 'staff' as const,
      userId: admin.id,
      activeRoleIds: ['system_admin'],
    };

    await confirmOrder(orderId, systemAdministrator);

    const order = await ordersApi.get(orderId);
    const auditEntries = (await ordersApi.detail(orderId))!.activity;
    expect(order).toMatchObject({ status: 'confirmed' });
    expect(auditEntries).toEqual([
      expect.objectContaining({
        action: 'update_status',
        oldValues: expect.objectContaining({ status: 'pending' }),
        newValues: expect.objectContaining({ status: 'confirmed' }),
      }),
      expect.objectContaining({
        action: 'order_accepted',
        adminId: undefined,
      }),
    ]);
  });

  it('finds an accepted Order by its Order Reference', async () => {
    const { orderId, orderReference } = await acceptOrder();
    const ordersApi = createOrders({ db: testDb.db });

    const result = await ordersApi.list({ search: orderReference });

    expect(result.total).toBe(1);
    expect(result.orders).toEqual([expect.objectContaining({ id: orderId, orderReference })]);
  });
  it('audit failure rolls back consumed stock, metadata, and the notification', async () => {
    const { orderId, variantId, orderReference } = await acceptOrder();
    const api = createOrders({ db: testDb.db });
    await confirmOrder(orderId);
    for (const status of ['processing', 'shipped'] as const) {
      await api.changeStatus(writer, orderId, { status });
    }
    const before = await api.detail(orderId);
    const stockBefore = await stockEffect(orderId, variantId);
    const fnName = `reject_test_audit_transition_${String(orderId)}`;
    await testDb.db.execute(
      sql.raw(`create function platform.${fnName}() returns trigger language plpgsql as $$
      begin if NEW.entity_id = '${String(orderId)}' then raise exception 'test audit failure'; end if; return NEW; end; $$`),
    );
    await testDb.db.execute(
      sql.raw(
        `create trigger ${fnName} before insert on platform.audit_log for each row execute function platform.${fnName}()`,
      ),
    );
    try {
      await expect(
        api.changeStatus(writer, orderId, {
          status: 'delivered',
          trackingNumber: 'rolled-back',
        }),
      ).rejects.toThrow();
      expect(await api.detail(orderId)).toEqual(before);
      expect(await stockEffect(orderId, variantId)).toEqual(stockBefore);
      expect(
        await testDb.db
          .select()
          .from(outbox)
          .where(eq(outbox.id, `order-status:${orderReference}:delivered`)),
      ).toEqual([]);
    } finally {
      await testDb.db.execute(sql.raw(`drop trigger ${fnName} on platform.audit_log`));
      await testDb.db.execute(sql.raw(`drop function platform.${fnName}()`));
    }
  });

  it('enqueue failure rolls back the stock settlement and status', async () => {
    const { orderId, variantId } = await acceptOrder();
    const api = createOrders({ db: testDb.db });
    const before = await api.detail(orderId);
    const stockBefore = await stockEffect(orderId, variantId);
    await testDb.db
      .execute(sql`create function platform.reject_test_status_email() returns trigger language plpgsql as $$
      begin if NEW.kind = 'order-status' then raise exception 'test enqueue failure'; end if; return NEW; end; $$`);
    await testDb.db
      .execute(sql`create trigger reject_test_status_email before insert on platform.outbox
      for each row execute function platform.reject_test_status_email()`);
    try {
      await expect(api.changeStatus(writer, orderId, { status: 'cancelled' })).rejects.toThrow();
      expect(await api.detail(orderId)).toEqual(before);
      expect(await stockEffect(orderId, variantId)).toEqual(stockBefore);
    } finally {
      await testDb.db.execute(sql`drop trigger reject_test_status_email on platform.outbox`);
      await testDb.db.execute(sql`drop function platform.reject_test_status_email()`);
    }
  });

  describe('status emails', () => {
    class FakeEmailProvider implements EmailProvider {
      sent: OutgoingEmail[] = [];
      failing = false;
      async send(email: OutgoingEmail) {
        if (this.failing) throw new Error('provider down');
        this.sent.push(email);
      }
    }

    const statusRowsFor = async (orderReference: string) =>
      (await testDb.db.select().from(outbox)).filter((row) =>
        row.id.startsWith(`order-status:${orderReference}:`),
      );

    it.each([
      ['shipped', ['confirmed', 'processing', 'shipped']],
      ['delivered', ['confirmed', 'processing', 'shipped', 'delivered']],
      ['cancelled', ['cancelled']],
    ] as const)(
      'sends exactly one %s email even when the transition is repeated',
      async (status, path) => {
        const { orderId, orderReference } = await acceptOrder();
        for (const step of path) {
          if (step === 'confirmed') await confirmOrder(orderId);
          else await transitionOrderStatus(orderId, { status: step });
        }
        await transitionOrderStatus(orderId, { status });
        await Promise.all([
          transitionOrderStatus(orderId, { status }),
          transitionOrderStatus(orderId, { status }),
        ]);

        const provider = new FakeEmailProvider();
        await createOutbox({ emailProvider: provider }).drain({ limit: 100 });

        const id = `order-status:${orderReference}:${status}`;
        const rows = await statusRowsFor(orderReference);
        expect(rows.filter((row) => row.id === id)).toHaveLength(1);
        const statusEmails = provider.sent.filter((email) => email.idempotencyKey === id);
        expect(statusEmails).toHaveLength(1);
        expect(JSON.stringify(statusEmails[0].react)).toContain(`/guest-orders/${orderReference}`);
        expect(statusEmails[0].to).toMatch(/^transition-\d+@example\.com$/);
      },
    );

    it('does not email for statuses that are not customer-facing', async () => {
      const { orderId, orderReference } = await acceptOrder();
      await confirmOrder(orderId);
      await transitionOrderStatus(orderId, { status: 'processing' });
      expect(await statusRowsFor(orderReference)).toHaveLength(0);
    });

    it('rolls the email back with a rejected transition', async () => {
      const { orderId, orderReference } = await acceptOrder();
      await expect(transitionOrderStatus(orderId, { status: 'delivered' })).rejects.toBeInstanceOf(
        InvalidOrderStatusTransitionError,
      );
      expect(await statusRowsFor(orderReference)).toHaveLength(0);
    });

    it('exhausts after repeated failures and a Staff retry re-queues and delivers it', async () => {
      const { orderId, orderReference } = await acceptOrder();
      await transitionOrderStatus(orderId, { status: 'cancelled' });
      const id = `order-status:${orderReference}:cancelled`;

      const provider = new FakeEmailProvider();
      provider.failing = true;
      const drainer = createOutbox({ emailProvider: provider });
      await testDb.db
        .update(outbox)
        .set({ attempts: 7, nextAttemptAt: new Date(Date.now() - 1000) })
        .where(eq(outbox.id, id));
      await drainer.drain({ limit: 100 });
      expect((await statusRowsFor(orderReference))[0].status).toBe('exhausted');

      expect(await retryOutbox(id)).toBe(true);
      expect(await retryOutbox(id)).toBe(false);
      provider.failing = false;
      await drainer.drain({ limit: 100 });

      expect((await statusRowsFor(orderReference))[0].status).toBe('delivered');
      expect(provider.sent.filter((email) => email.idempotencyKey === id)).toHaveLength(1);
    });
  });
});
