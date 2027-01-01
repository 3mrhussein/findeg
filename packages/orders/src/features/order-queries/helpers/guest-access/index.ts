import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import {
  guestAccessCodes,
  guestAccessRequests,
  orders,
  type GuestAccessRequest,
} from '@findeg/db/schema/orders';
import {
  resolveOrderDatabase,
  withOrderTransaction,
  type OrderReadExecutor,
  type OrderTransaction,
} from '../../../../helpers/database';

export const GUEST_ACCESS_TTL_MINUTES = 15;
export const GUEST_ACCESS_MAX_ATTEMPTS = 5;
export const GUEST_ACCESS_MAX_REQUESTS_PER_HOUR = 3;

const live = and(
  isNull(guestAccessRequests.consumedAt),
  gt(guestAccessRequests.expiresAt, sql`now()`),
  lt(guestAccessRequests.attempts, GUEST_ACCESS_MAX_ATTEMPTS),
);

export async function findGuestOrder(
  reference: string,
  email: string,
  tx?: OrderTransaction,
): Promise<{ id: number; orderReference: string } | null> {
  return withOrderTransaction(tx, async (executor) => {
    const rows = await executor
      .select({ id: orders.id, orderReference: orders.orderReference })
      .from(orders)
      .where(and(eq(orders.orderReference, reference), sql`lower(${orders.guestEmail}) = ${email}`))
      .limit(1);
    return rows.at(0) ?? null;
  });
}

export async function findOrderIdByReference(
  reference: string,
  tx?: OrderTransaction,
): Promise<number | null> {
  return withOrderTransaction(tx, async (executor) => {
    const rows = await executor
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.orderReference, reference))
      .limit(1);
    return rows.at(0)?.id ?? null;
  });
}

export async function createRequest(
  orderId: number,
  tx: OrderTransaction,
): Promise<GuestAccessRequest | null> {
  await tx.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)).for('update');

  const countRows = await tx
    .select({ count: sql<number>`cast(count(*) as integer)` })
    .from(guestAccessRequests)
    .where(
      and(
        eq(guestAccessRequests.orderId, orderId),
        sql`${guestAccessRequests.createdAt} > now() - interval '1 hour'`,
      ),
    );
  const count = countRows.at(0)?.count ?? 0;
  if (count >= GUEST_ACCESS_MAX_REQUESTS_PER_HOUR) return null;

  const rows = await tx
    .insert(guestAccessRequests)
    .values({
      orderId,
      expiresAt: sql`now() + make_interval(mins => ${GUEST_ACCESS_TTL_MINUTES})`,
    })
    .returning();
  return rows.at(0) ?? null;
}

export async function findLiveRequest(
  id: string,
  executor?: OrderReadExecutor,
): Promise<(GuestAccessRequest & { orderReference: string; guestEmail: string | null }) | null> {
  const exec = executor ?? (await resolveOrderDatabase());
  const rows = await exec
    .select({
      request: guestAccessRequests,
      orderReference: orders.orderReference,
      guestEmail: orders.guestEmail,
    })
    .from(guestAccessRequests)
    .innerJoin(orders, eq(orders.id, guestAccessRequests.orderId))
    .where(and(eq(guestAccessRequests.id, id), live))
    .limit(1);
  const row = rows.at(0);
  return row
    ? { ...row.request, orderReference: row.orderReference, guestEmail: row.guestEmail }
    : null;
}

export async function addCodeHash(requestId: string, codeHash: string): Promise<void> {
  const db = await resolveOrderDatabase();
  await db.insert(guestAccessCodes).values({ requestId, codeHash }).onConflictDoNothing();
}

export async function attemptVerification(
  orderId: number,
  matches: (requestId: string, storedHashes: string[]) => boolean,
): Promise<boolean> {
  const db = await resolveOrderDatabase();
  return db.transaction(async (tx) => {
    const requests = await tx
      .select({ id: guestAccessRequests.id })
      .from(guestAccessRequests)
      .where(and(eq(guestAccessRequests.orderId, orderId), live))
      .for('update');

    let matched: string | null = null;
    for (const { id } of requests) {
      await tx
        .update(guestAccessRequests)
        .set({ attempts: sql`${guestAccessRequests.attempts} + 1` })
        .where(eq(guestAccessRequests.id, id));

      const stored = await tx
        .select({ codeHash: guestAccessCodes.codeHash })
        .from(guestAccessCodes)
        .where(eq(guestAccessCodes.requestId, id));
      if (
        !matched &&
        matches(
          id,
          stored.map((c) => c.codeHash),
        )
      ) {
        matched = id;
      }
    }

    if (!matched) return false;
    await tx
      .update(guestAccessRequests)
      .set({ consumedAt: sql`now()` })
      .where(eq(guestAccessRequests.id, matched));
    return true;
  });
}
