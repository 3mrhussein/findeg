import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { orders } from '@findeg/db/schema/orders';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';
import { readOrderPaymentStatus } from '../../order-reads';
import { createOrders } from '../../../helpers';
import { PERMISSION_CODES } from '@findeg/db/types';

describe('@findeg/orders -> @findeg/payments synchronous in-tx read contract', () => {
  let testDb: TestDatabase;
  let staffUserId: number;

  beforeAll(async () => {
    testDb = connectToTestDatabase();
    const email = `orders-pay-${randomUUID().slice(0, 8)}@findeg.test`;
    const rows = await testDb.sql<{ id: number }[]>`
      insert into identity.users (email, portal_role) values (${email}, 'staff') returning id
    `;
    const user = rows.at(0);
    if (!user) throw new Error('Failed to seed staff user');
    staffUserId = user.id;
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('reads derived payment status inside the same Postgres transaction and never creates orders.payment_view', async () => {
    const views = await testDb.sql`
      select table_name from information_schema.tables
      where table_schema = 'orders' and table_name = 'payment_view'
    `;
    expect(views).toHaveLength(0);

    const inserted = await testDb.db
      .insert(orders)
      .values({
        guestEmail: `guest-${randomUUID().slice(0, 8)}@findeg.test`,
        status: 'delivered',
        paymentStatus: 'unpaid',
        subtotal: '100.00',
        shippingCost: '50.00',
        totalAmount: '150.00',
      })
      .returning();
    const order = inserted.at(0);
    if (!order) throw new Error('Failed to insert test order');

    await testDb.db
      .transaction(async (tx) => {
        const before = await readOrderPaymentStatus(tx, order);
        expect(before).toMatchObject({
          orderId: order.id,
          status: 'unpaid',
          source: 'legacy_fallback',
        });

        await tx.update(orders).set({ paymentStatus: 'paid' }).where(eq(orders.id, order.id));
        const updatedRows = await tx.select().from(orders).where(eq(orders.id, order.id));
        const updated = updatedRows.at(0);
        if (!updated) throw new Error('Expected updated order inside tx');

        // Reads uncommitted state inside the exact same Postgres transaction.
        const after = await readOrderPaymentStatus(tx, updated);
        expect(after).toMatchObject({
          orderId: order.id,
          status: 'paid',
          source: 'legacy_fallback',
        });

        tx.rollback();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Error) || !err.message.includes('Rollback')) throw err;
      });

    const changed = await createOrders({ db: testDb.db }).changePaymentStatus(
      {
        kind: 'staff',
        userId: staffUserId,
        permissionCodes: [PERMISSION_CODES.ADMIN_ORDERS_WRITE],
      },
      order.id,
      'paid',
    );
    expect(changed).toEqual({ changed: true, previousStatus: 'unpaid', status: 'paid' });
  });
});
