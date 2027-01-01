import { and, eq, sql } from 'drizzle-orm';
import { checkoutIdempotency, type CheckoutIdempotency } from '@findeg/db/schema/orders';
import type { CheckoutReceipt } from '@findeg/db/types';
import {
  resolveOrderDatabase,
  withOrderTransaction,
  type OrderReadExecutor,
  type OrderTransaction,
} from '../../../../helpers/database';

/** Rows older than this are expired: invisible to lookups and recycled by `claimKey` (ADR-0005). */
export const IDEMPOTENCY_RETENTION_HOURS = 24;
const retentionCutoff = sql.raw(`now() - interval '${String(IDEMPOTENCY_RETENTION_HOURS)} hours'`);

const UNIQUE_VIOLATION = '23505';
const SCOPE_KEY_INDEX = 'uq_checkout_idempotency_scope_key';

export function isScopeKeyConflict(err: unknown): boolean {
  if (err instanceof ScopeKeyConflictError) return true;
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    const e = current as { code?: unknown; constraint_name?: unknown; constraint?: unknown };
    if (
      e.code === UNIQUE_VIOLATION &&
      (e.constraint_name === SCOPE_KEY_INDEX || e.constraint === SCOPE_KEY_INDEX)
    ) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function findByScopeAndKey(
  scope: string,
  key: string,
  executor?: OrderReadExecutor,
): Promise<CheckoutIdempotency | null> {
  const exec = executor ?? (await resolveOrderDatabase());
  const rows = await exec
    .select()
    .from(checkoutIdempotency)
    .where(
      and(
        eq(checkoutIdempotency.scope, scope),
        eq(checkoutIdempotency.key, key),
        sql`${checkoutIdempotency.createdAt} >= ${retentionCutoff}`,
      ),
    )
    .limit(1);

  return rows.at(0) ?? null;
}

export class ScopeKeyConflictError extends Error {
  constructor() {
    super(`Idempotency key already in use (${SCOPE_KEY_INDEX})`);
    this.name = 'ScopeKeyConflictError';
  }
}

export async function claimKey(
  data: {
    scope: string;
    key: string;
    fingerprint: string;
  },
  tx?: OrderTransaction,
): Promise<CheckoutIdempotency> {
  return withOrderTransaction(tx, async (executor) => {
    const rows = await executor
      .insert(checkoutIdempotency)
      .values({
        scope: data.scope,
        key: data.key,
        fingerprint: data.fingerprint,
      })
      .onConflictDoUpdate({
        target: [checkoutIdempotency.scope, checkoutIdempotency.key],
        set: {
          fingerprint: data.fingerprint,
          orderId: null,
          orderReference: null,
          response: null,
          createdAt: sql`now()`,
        },
        setWhere: sql`${checkoutIdempotency.createdAt} < ${retentionCutoff}`,
      })
      .returning();
    const row = rows.at(0);
    if (!row) throw new ScopeKeyConflictError();
    return row;
  });
}

export async function recordSuccess(
  id: number,
  data: {
    orderId: number;
    orderReference: string;
    response: CheckoutReceipt;
  },
  tx?: OrderTransaction,
): Promise<CheckoutIdempotency> {
  return withOrderTransaction(tx, async (executor) => {
    const rows = await executor
      .update(checkoutIdempotency)
      .set({
        orderId: data.orderId,
        orderReference: data.orderReference,
        response: data.response,
      })
      .where(eq(checkoutIdempotency.id, id))
      .returning();
    const row = rows.at(0);
    if (!row) throw new Error(`Failed to update orders.checkout_idempotency row ${String(id)}`);
    return row;
  });
}

export async function purgeExpired(): Promise<number> {
  const db = await resolveOrderDatabase();
  const rows = await db
    .delete(checkoutIdempotency)
    .where(sql`${checkoutIdempotency.createdAt} < ${retentionCutoff}`)
    .returning({ id: checkoutIdempotency.id });
  return rows.length;
}
