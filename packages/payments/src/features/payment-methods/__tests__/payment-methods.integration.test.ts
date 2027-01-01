import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { paymentMethods } from '@findeg/db/schema/payments';
import {
  connectToTestDatabase,
  type TestDatabase,
} from '../../../../../../configs/vitest/postgres';
import { getOrderPaymentStatus, getPaymentMethodsByUserId } from '../../../index';

describe('@findeg/payments integration', () => {
  let testDb: TestDatabase;
  let userId: number;

  beforeAll(async () => {
    testDb = connectToTestDatabase();
    const email = `payments-${randomUUID().slice(0, 8)}@findeg.test`;
    const rows = await testDb.sql<{ id: number }[]>`
      insert into identity.users (email, portal_role) values (${email}, 'customer') returning id
    `;
    const created = rows.at(0);
    if (!created) throw new Error('Failed to seed test user');
    userId = created.id;
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('reads payment_methods ordered default-first and evaluates derived status inside a transaction', async () => {
    await testDb.db
      .transaction(async (tx) => {
        await tx.insert(paymentMethods).values([
          {
            userId,
            provider: 'stripe',
            tokenReference: 'tok_secondary',
            displayLabel: 'Card',
            isDefault: false,
          },
          {
            userId,
            provider: 'paymob',
            tokenReference: 'tok_default',
            displayLabel: 'Paymob',
            isDefault: true,
          },
        ]);

        const methods = await getPaymentMethodsByUserId(userId, tx);
        expect(methods.map((m) => m.provider)).toEqual(['paymob', 'stripe']);

        const status = await getOrderPaymentStatus(tx, {
          orderId: 1,
          orderStatus: 'delivered',
          orderTotalPiasters: 5000n,
          events: [{ type: 'cod_collected', amountPiasters: 5000n }],
        });
        expect(status.status).toBe('paid');
        expect(status.source).toBe('ledger');

        tx.rollback();
      })
      .catch((err: unknown) => {
        if (!(err instanceof Error) || !err.message.includes('Rollback')) throw err;
      });
  });
});
