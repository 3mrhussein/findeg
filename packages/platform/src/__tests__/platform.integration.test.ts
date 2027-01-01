import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import * as platformSchema from '@findeg/db/schema/platform';
import { audit, flags, notifications, outbox, searchLogs, timers, withTransaction } from '../index';
import { runWorkerTick } from '../features/worker';

const client = postgres(inject('integrationDatabaseUrl'), {
  max: 1,
  onnotice: () => {},
  transform: { undefined: null },
});
const db = drizzle(client, { schema: platformSchema });

beforeEach(async () => {
  await db.delete(platformSchema.outbox);
  await db.delete(platformSchema.auditLog);
  await db.delete(platformSchema.timers);
  await db.delete(platformSchema.featureFlags);
  await db.delete(platformSchema.notifications);
  await db.delete(platformSchema.searchLogs);
});

afterAll(async () => {
  await client.end({ timeout: 5 });
});

describe('@findeg/platform Postgres integration', () => {
  it('commits atomic outbox.enqueue and audit.record inside withTransaction', async () => {
    const now = new Date('2027-01-01T12:00:00.000Z');

    await withTransaction(db, async (tx) => {
      const first = await outbox.enqueue(tx, {
        id: 'order-accepted:FE-100',
        kind: 'orders.accepted',
        payload: { orderId: 100 },
        nextAttemptAt: now,
      });
      const dup = await outbox.enqueue(tx, {
        id: 'order-accepted:FE-100',
        kind: 'orders.accepted',
        payload: { orderId: 100 },
        nextAttemptAt: now,
      });
      expect(first.enqueued).toBe(true);
      expect(dup.enqueued).toBe(false);

      const entry = await audit.record(tx, {
        adminUserId: 7,
        entityType: 'Order',
        entityId: 'FE-100',
        action: 'accept',
        newValues: { status: 'accepted' },
        createdAt: now,
      });
      expect(entry.entityId).toBe('FE-100');
    });

    const outboxRows = await db.select().from(platformSchema.outbox);
    const auditRows = await db.select().from(platformSchema.auditLog);
    expect(outboxRows).toHaveLength(1);
    expect(auditRows).toHaveLength(1);
  });

  it('rolls back outbox.enqueue and audit.record when withTransaction throws', async () => {
    const now = new Date('2027-01-01T12:00:00.000Z');

    await expect(
      withTransaction(db, async (tx) => {
        await outbox.enqueue(tx, {
          id: 'order-accepted:FE-ROLLBACK',
          kind: 'orders.accepted',
          payload: { orderId: 101 },
          nextAttemptAt: now,
        });
        await audit.record(tx, {
          adminUserId: 7,
          entityType: 'Order',
          entityId: 'FE-ROLLBACK',
          action: 'accept',
          createdAt: now,
        });
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');

    expect(await db.select().from(platformSchema.outbox)).toEqual([]);
    expect(await db.select().from(platformSchema.auditLog)).toEqual([]);
  });

  it('supports timer schedule, dedupe, cancel, claim, complete, retry, and fail', async () => {
    const now = new Date('2027-01-01T12:00:00.000Z');
    const due = new Date('2027-01-01T11:55:00.000Z');
    const later = new Date('2027-01-01T13:00:00.000Z');

    const created = await timers.schedule(db, {
      kind: 'orders.expire',
      dedupeKey: 'expire:1',
      payload: { orderId: 1 },
      runAt: due,
      now,
      maxAttempts: 2,
    });
    expect(created).not.toBeNull();
    expect(
      await timers.schedule(db, {
        kind: 'orders.expire',
        dedupeKey: 'expire:1',
        runAt: due,
        now,
      }),
    ).toBeNull();

    const cancelled = await timers.schedule(db, {
      kind: 'orders.cancel-me',
      dedupeKey: 'cancel:1',
      runAt: due,
      now,
    });
    expect(cancelled).not.toBeNull();
    expect(await timers.cancel(db, { dedupeKey: 'cancel:1', now })).toBe(true);
    expect(await timers.cancel(db, { dedupeKey: 'cancel:1', now })).toBe(false);

    await timers.schedule(db, {
      kind: 'orders.future',
      runAt: later,
      now,
    });

    const claimed = await timers.claimDue(db, { now, workerId: 'worker-a', limit: 10 });
    expect(claimed).toHaveLength(1);
    expect(claimed[0]?.id).toBe(created?.id);
    expect(claimed[0]?.attempts).toBe(1);

    const retry = await timers.markFailed(db, {
      id: claimed[0].id,
      workerId: 'worker-a',
      attempts: 1,
      maxAttempts: 2,
      error: 'transient',
      now,
      retryAt: due,
    });
    expect(retry).toEqual({ updated: true, failed: false });

    const claimedAgain = await timers.claimDue(db, { now, workerId: 'worker-b', limit: 10 });
    expect(claimedAgain).toHaveLength(1);
    expect(claimedAgain[0]?.attempts).toBe(2);

    const finalFailure = await timers.markFailed(db, {
      id: claimedAgain[0].id,
      workerId: 'worker-b',
      attempts: 2,
      maxAttempts: 2,
      error: 'permanent',
      now,
    });
    expect(finalFailure).toEqual({ updated: true, failed: true });

    const completable = await timers.schedule(db, {
      kind: 'orders.complete',
      runAt: due,
      now,
    });
    expect(completable).not.toBeNull();
    const [claimedComplete] = await timers.claimDue(db, { now, workerId: 'worker-c', limit: 10 });
    expect(
      await timers.markCompleted(db, {
        id: claimedComplete.id,
        workerId: 'worker-c',
        completedAt: now,
      }),
    ).toBe(true);

    const [persisted] = await db
      .select()
      .from(platformSchema.timers)
      .where(eq(platformSchema.timers.id, claimedComplete.id));
    expect(persisted.status).toBe('completed');
  });

  it('supports feature flag get, set (insert + update), and list', async () => {
    const now = new Date('2027-01-01T12:00:00.000Z');

    expect(await flags.get('checkout.v2', db)).toBe(false);

    const created = await flags.set(
      { key: 'checkout.v2', enabled: true, description: 'v2 rollout', updatedByUserId: 9, now },
      db,
    );
    expect(created.enabled).toBe(true);
    expect(await flags.get('checkout.v2', db)).toBe(true);

    const updated = await flags.set(
      { key: 'checkout.v2', enabled: false, updatedByUserId: 12, now },
      db,
    );
    expect(updated.id).toBe(created.id);
    expect(updated.enabled).toBe(false);
    expect(updated.description).toBe('v2 rollout');
    expect(updated.updatedByUserId).toBe(12);

    await flags.set({ key: 'alpha.flag', enabled: true, now }, db);
    const listed = await flags.list(db);
    expect(listed.map((row) => row.key)).toEqual(['alpha.flag', 'checkout.v2']);
  });

  it('supports notification create, unread queries, pagination, markRead, and markAllRead', async () => {
    const t1 = new Date('2027-01-01T10:00:00.000Z');
    const t2 = new Date('2027-01-01T11:00:00.000Z');
    const t3 = new Date('2027-01-01T12:00:00.000Z');

    await notifications.create(
      { userId: 42, type: 'order', titleEn: 'First', titleAr: 'الأول', createdAt: t1 },
      db,
    );
    await notifications.create(
      { userId: 42, type: 'order', titleEn: 'Second', titleAr: 'الثاني', createdAt: t2 },
      db,
    );
    await notifications.create(
      { userId: 42, type: 'promo', titleEn: 'Third', titleAr: 'الثالث', createdAt: t3 },
      db,
    );

    expect(await notifications.getUnreadCount(42, db)).toBe(3);
    const unread = await notifications.getUnread(42, 2, db);
    expect(unread.map((row) => row.titleEn)).toEqual(['Third', 'Second']);

    await notifications.markRead(unread[0].id, 42, db);
    expect(await notifications.getUnreadCount(42, db)).toBe(2);

    const onlyUnread = await notifications.getAll(42, 1, 10, true, db);
    expect(onlyUnread.map((row) => row.titleEn)).toEqual(['Second', 'First']);

    const page2 = await notifications.getAll(42, 2, 2, false, db);
    expect(page2.map((row) => row.titleEn)).toEqual(['First']);

    await notifications.markAllRead(42, db);
    expect(await notifications.getUnreadCount(42, db)).toBe(0);
  });

  it('drains due outbox rows and timers in one worker tick', async () => {
    const now = new Date('2027-01-01T12:00:00.000Z');
    const due = new Date('2027-01-01T11:59:00.000Z');

    await withTransaction(db, async (tx) => {
      await outbox.enqueue(tx, {
        id: 'evt-worker-1',
        kind: 'demo.outbox',
        payload: { ref: 'abc' },
        nextAttemptAt: due,
      });
      await timers.schedule(tx, {
        kind: 'demo.timer',
        payload: { ref: 'xyz' },
        runAt: due,
        now,
      });
    });

    const handledOutbox: string[] = [];
    const handledTimers: string[] = [];

    const result = await runWorkerTick({
      db,
      now,
      workerId: 'worker-integration',
      leaseTokenFactory: () => 'lease-integration',
      outboxHandlers: {
        'demo.outbox': (row) => {
          handledOutbox.push(row.id);
          return Promise.resolve('delivered');
        },
      },
      timerHandlers: {
        'demo.timer': (row) => {
          handledTimers.push(row.kind);
          return Promise.resolve();
        },
      },
    });

    expect(handledOutbox).toEqual(['evt-worker-1']);
    expect(handledTimers).toEqual(['demo.timer']);
    expect(result).toEqual({
      outbox: { claimed: 1, processed: 1, expired: 0, failed: 0, exhausted: 0 },
      timers: { claimed: 1, completed: 1, failed: 0, retried: 0 },
    });

    const [outboxRow] = await db.select().from(platformSchema.outbox);
    const [timerRow] = await db.select().from(platformSchema.timers);
    expect(outboxRow.status).toBe('delivered');
    expect(timerRow.status).toBe('completed');
  });

  it('records and aggregates platform.search_logs analytics', async () => {
    await searchLogs.record(
      { query: 'notebook', locale: 'en', resultsCount: 5, userId: 1, sessionId: 's1' },
      db,
    );
    await searchLogs.record({ query: 'unicorn', locale: 'ar', resultsCount: 0 }, db);

    const metrics = await searchLogs.getMetrics(30, db);
    expect(metrics.totalSearches).toBe(2);
    expect(metrics.zeroResultsCount).toBe(1);
    expect(metrics.zeroResultsRate).toBe(50);

    const top = await searchLogs.getTopSearches(30, 10, db);
    expect(top).toHaveLength(2);

    const zero = await searchLogs.getZeroResultSearches(30, 10, db);
    expect(zero.map((row) => row.query)).toEqual(['unicorn']);

    const lowCtr = await searchLogs.getLowCTRSearches(30, 10, 1, db);
    expect(lowCtr.map((row) => row.query).sort()).toEqual(['notebook', 'unicorn']);

    const langs = await searchLogs.getLanguageBreakdown(30, db);
    expect(
      langs
        .map((row) => ({ locale: row.locale, pct: row.percentage }))
        .sort((a, b) => a.locale.localeCompare(b.locale)),
    ).toEqual([
      { locale: 'ar', pct: 50 },
      { locale: 'en', pct: 50 },
    ]);
  });
});
