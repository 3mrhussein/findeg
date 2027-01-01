import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { users } from '@findeg/db/schema/identity';
import {
  checkoutIdempotency,
  guestAccessRequests,
  orderItems,
  orders,
} from '@findeg/db/schema/orders';
import { outbox, timers } from '@findeg/db/schema/platform';
import {
  GUEST_ACCESS_KIND,
  ORDER_ACCEPTED_KIND,
  ORDER_CONFIRMED_KIND,
  ORDER_STATUS_KIND,
  checkoutIdempotencyQueries,
  guestAccessId,
  orderAcceptedId,
  orderConfirmedId,
  orderStatusId,
} from '@findeg/orders';
import { createPartnerMembershipServices, type StaffActor } from '@findeg/partners';
import { outbox as platformOutbox } from '@findeg/platform';
import { runWorkerTick } from '@findeg/platform/worker';
import { connectToTestDatabase, type TestDatabase } from '../../../../configs/vitest/postgres';
import {
  PARTNER_INVITATION_KIND,
  createOutboxHandlers,
  partnerInvitationId,
} from '../../features/outbox';
import {
  CHECKOUT_IDEMPOTENCY_CLEANUP_TIMER_KIND,
  OUTBOX_CLEANUP_TIMER_KIND,
  createWorkerOutboxHandlers,
  createWorkerTimerHandlers,
  ensureCleanupTimers,
  runCleanupTimers,
} from '../runtime';

describe('Background worker runtime integration (Postgres 16)', () => {
  let testDb: TestDatabase;
  let staff: StaffActor;
  let sequence = 0;

  beforeAll(async () => {
    testDb = connectToTestDatabase();
    const inserted = await testDb.db
      .insert(users)
      .values({ email: 'worker-int-staff@findeg.test', portalRole: 'staff' })
      .returning();
    const staffUser = inserted.at(0);
    if (!staffUser) throw new Error('Failed to seed staff user');
    staff = { kind: 'staff', userId: staffUser.id, permissionCodes: ['partners.manage'] };
  });

  afterAll(async () => {
    await testDb.close();
  });

  beforeEach(async () => {
    await testDb.db.delete(outbox);
    await testDb.db.delete(timers);
    await testDb.db.delete(checkoutIdempotency);
  });

  async function seedOrder(email: string, name: string, phone: string) {
    sequence += 1;
    const reference = `FE-WK${String(sequence).padStart(4, '0')}`;
    const inserted = await testDb.db
      .insert(orders)
      .values({
        orderReference: reference,
        guestEmail: email,
        status: 'pending',
        paymentStatus: 'unpaid',
        subtotal: '150.00',
        shippingCost: '25.00',
        totalAmount: '175.00',
        paymentMethod: 'cod',
        shippingAddressSnapshot: {
          fullName: name,
          phone,
          city: 'Cairo',
          area: 'Maadi',
          street: 'Road 9',
        },
      })
      .returning();
    const order = inserted.at(0);
    if (!order) throw new Error('Failed to seed order');
    await testDb.db.insert(orderItems).values({
      orderId: order.id,
      quantity: 1,
      productNameSnapshot: 'Drafting Pencil',
      totalPrice: '150.00',
      totalAmount: '150.00',
    });
    return order;
  }

  it('drains order.accepted v1, order.confirmed v1, order-status, guest-access, and partner-invitation via logging mail adapter with zero PII', async () => {
    const prevAppEnv = process.env.APP_ENV;
    process.env.APP_ENV = 'staging';

    try {
      const order = await seedOrder('pii-guest@example.com', 'Nadia Karim', '01099887766');
      const liveRequest = (
        await testDb.db
          .insert(guestAccessRequests)
          .values({
            orderId: order.id,
            expiresAt: sql`now() + interval '15 minutes'`,
          })
          .returning()
      ).at(0);
      const expiredRequest = (
        await testDb.db
          .insert(guestAccessRequests)
          .values({
            orderId: order.id,
            expiresAt: sql`now() - interval '1 minute'`,
          })
          .returning()
      ).at(0);
      if (!liveRequest || !expiredRequest) throw new Error('Failed to seed guest access requests');

      const partners = createPartnerMembershipServices({ db: testDb.db });
      const createdPartner = await partners.partners.createPartner(staff, {
        code: `worker-partner-${sequence}`,
        nameEn: 'Worker School',
        nameAr: 'مدرسة',
      });
      if (!createdPartner.success) throw new Error(createdPartner.error);
      const invite = await partners.invitations.invite(staff, createdPartner.data.id, {
        email: 'pii-partner@example.com',
        roles: ['list-manager'],
      });
      if (!invite.success) throw new Error(invite.error);

      const now = new Date();
      const acceptedId = orderAcceptedId(order.id);
      const confirmedId = orderConfirmedId(order.id);
      const statusId = orderStatusId(order.orderReference, 'shipped');
      const liveGuestId = guestAccessId(liveRequest.id);
      const expiredGuestId = guestAccessId(expiredRequest.id);
      const inviteOutboxId = partnerInvitationId(invite.data.invitation.id, 'worker-delivery-1');
      const expiredInviteId = partnerInvitationId(999_999, 'worker-delivery-missing');

      await testDb.db.transaction(async (tx) => {
        await platformOutbox.enqueue(tx, {
          id: acceptedId,
          kind: ORDER_ACCEPTED_KIND,
          payload: { orderId: order.id, amountDue: '175.00', method: 'cod' },
          nextAttemptAt: now,
        });
        await platformOutbox.enqueue(tx, {
          id: confirmedId,
          kind: ORDER_CONFIRMED_KIND,
          payload: { orderId: order.id },
          nextAttemptAt: now,
        });
        await platformOutbox.enqueue(tx, {
          id: statusId,
          kind: ORDER_STATUS_KIND,
          payload: { orderId: order.id, status: 'shipped' },
          nextAttemptAt: now,
        });
        await platformOutbox.enqueue(tx, {
          id: liveGuestId,
          kind: GUEST_ACCESS_KIND,
          payload: { accessRequestId: liveRequest.id },
          nextAttemptAt: now,
        });
        await platformOutbox.enqueue(tx, {
          id: expiredGuestId,
          kind: GUEST_ACCESS_KIND,
          payload: { accessRequestId: expiredRequest.id },
          nextAttemptAt: now,
        });
        await platformOutbox.enqueue(tx, {
          id: inviteOutboxId,
          kind: PARTNER_INVITATION_KIND,
          payload: { invitationId: invite.data.invitation.id },
          nextAttemptAt: now,
        });
        await platformOutbox.enqueue(tx, {
          id: expiredInviteId,
          kind: PARTNER_INVITATION_KIND,
          payload: { invitationId: 999_999 },
          nextAttemptAt: now,
        });
      });

      const logs: string[] = [];
      const outboxHandlers = createWorkerOutboxHandlers(
        createOutboxHandlers({
          writeLog: (line) => logs.push(line),
          invitations: partners.invitations,
        }),
      );

      const tick = await runWorkerTick({
        db: testDb.db,
        now,
        workerId: 'worker-int-test',
        outboxHandlers,
        timerHandlers: {},
        outboxBatchSize: 20,
      });

      expect(tick.outbox).toEqual({
        claimed: 7,
        processed: 5,
        expired: 2,
        failed: 0,
        exhausted: 0,
      });

      const rows = await testDb.db.select().from(outbox);
      const statusById = new Map(rows.map((row) => [row.id, row.status]));
      expect(statusById.get(acceptedId)).toBe('delivered');
      expect(statusById.get(confirmedId)).toBe('delivered');
      expect(statusById.get(statusId)).toBe('delivered');
      expect(statusById.get(liveGuestId)).toBe('delivered');
      expect(statusById.get(expiredGuestId)).toBe('expired');
      expect(statusById.get(inviteOutboxId)).toBe('delivered');
      expect(statusById.get(expiredInviteId)).toBe('expired');

      const parsedLogs = logs.map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(parsedLogs).toHaveLength(5);
      expect(parsedLogs).toContainEqual({
        eventId: acceptedId,
        kind: ORDER_ACCEPTED_KIND,
        orderId: order.id,
      });
      expect(parsedLogs).toContainEqual({
        eventId: confirmedId,
        kind: ORDER_CONFIRMED_KIND,
        orderId: order.id,
      });
      expect(parsedLogs).toContainEqual({
        eventId: statusId,
        kind: ORDER_STATUS_KIND,
        orderId: order.id,
      });
      expect(parsedLogs).toContainEqual({
        eventId: liveGuestId,
        kind: GUEST_ACCESS_KIND,
        orderId: order.id,
      });
      expect(parsedLogs).toContainEqual({
        eventId: inviteOutboxId,
        kind: PARTNER_INVITATION_KIND,
      });

      const combinedLogs = logs.join('\n');
      expect(combinedLogs).not.toMatch(
        /pii-guest@example\.com|pii-partner@example\.com|Nadia|Karim|01099887766|invitations\/|order-lookup|guest-orders/,
      );
    } finally {
      if (prevAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevAppEnv;
    }
  });

  it('registers, runs, and reschedules both cleanup timers via platform.timers', async () => {
    const now = new Date();
    const intervalMs = 3_600_000;

    await testDb.db.insert(outbox).values([
      {
        id: 'old-delivered-outbox',
        kind: 'order.confirmed',
        payload: { orderId: 1 },
        status: 'delivered',
        deliveredAt: sql`now() - interval '31 days'` as never,
      },
      {
        id: 'recent-delivered-outbox',
        kind: 'order.confirmed',
        payload: { orderId: 2 },
        status: 'delivered',
        deliveredAt: sql`now() - interval '5 days'` as never,
      },
      {
        id: 'pending-outbox',
        kind: 'order.confirmed',
        payload: { orderId: 3 },
        status: 'pending',
      },
      {
        id: 'exhausted-outbox',
        kind: 'order.confirmed',
        payload: { orderId: 4 },
        status: 'exhausted',
      },
    ]);

    await testDb.db.insert(checkoutIdempotency).values([
      {
        scope: 'cleanup-old',
        key: 'old-key',
        fingerprint: 'f1',
        createdAt: sql`now() - interval '25 hours'` as never,
      },
      {
        scope: 'cleanup-recent',
        key: 'recent-key',
        fingerprint: 'f2',
        createdAt: sql`now() - interval '2 hours'` as never,
      },
    ]);

    await ensureCleanupTimers({ db: testDb.db, now, intervalMs });
    // Repeating registration in the same interval slot must be idempotent.
    await ensureCleanupTimers({ db: testDb.db, now, intervalMs });

    const initialTimers = await testDb.db.select().from(timers);
    expect(initialTimers).toHaveLength(2);
    expect(initialTimers.map((row) => row.kind).sort()).toEqual([
      CHECKOUT_IDEMPOTENCY_CLEANUP_TIMER_KIND,
      OUTBOX_CLEANUP_TIMER_KIND,
    ]);

    const cleanupLogs: string[] = [];
    const timerHandlers = createWorkerTimerHandlers({
      db: testDb.db,
      intervalMs,
      now: () => now,
      writeLog: (line) => cleanupLogs.push(line),
      purgeCheckoutIdempotency: () => checkoutIdempotencyQueries.purgeExpired(),
    });

    const tick = await runWorkerTick({
      db: testDb.db,
      now,
      workerId: 'worker-cleanup',
      outboxHandlers: {},
      timerHandlers,
      timerBatchSize: 10,
    });

    expect(tick.timers).toEqual({
      claimed: 2,
      completed: 2,
      failed: 0,
      retried: 0,
    });

    const remainingOutbox = await testDb.db.select({ id: outbox.id }).from(outbox);
    expect(remainingOutbox.map((row) => row.id).sort()).toEqual([
      'exhausted-outbox',
      'pending-outbox',
      'recent-delivered-outbox',
    ]);

    const remainingIdempotency = await testDb.db
      .select({ scope: checkoutIdempotency.scope })
      .from(checkoutIdempotency);
    expect(remainingIdempotency.map((row) => row.scope)).toEqual(['cleanup-recent']);

    const allTimers = await testDb.db.select().from(timers);
    const completed = allTimers.filter((row) => row.status === 'completed');
    const pending = allTimers.filter((row) => row.status === 'pending');
    expect(completed).toHaveLength(2);
    expect(pending).toHaveLength(2);
    for (const next of pending) {
      expect(next.runAt.getTime()).toBe(now.getTime() + intervalMs);
    }

    const parsedCleanupLogs = cleanupLogs.map(
      (line) => JSON.parse(line) as Record<string, unknown>,
    );
    expect(parsedCleanupLogs).toContainEqual({
      event: 'worker.cleanup',
      kind: OUTBOX_CLEANUP_TIMER_KIND,
      deleted: 1,
    });
    expect(parsedCleanupLogs).toContainEqual({
      event: 'worker.cleanup',
      kind: CHECKOUT_IDEMPOTENCY_CLEANUP_TIMER_KIND,
      deleted: 1,
    });

    // Programmatic helper runs cleanly even when no new rows are due.
    const helperTick = await runCleanupTimers({
      db: testDb.db,
      now: new Date(now.getTime() + intervalMs),
      intervalMs,
      writeLog: () => {},
      purgeCheckoutIdempotency: () => checkoutIdempotencyQueries.purgeExpired(),
    });
    expect(helperTick.timers.completed).toBe(2);
  });
});
