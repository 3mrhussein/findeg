import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, lt, lte, or, sql } from 'drizzle-orm';
import {
  outbox,
  OUTBOX_STATUSES,
  type OutboxRow,
  type OutboxStatus,
} from '@findeg/db/schema/platform';
import { assertInvariant } from '@findeg/domain-errors';
import {
  DEFAULT_CLAIM_LIMIT,
  MAX_LAST_ERROR_LENGTH,
  OUTBOX_DEFAULT_LEASE_SECONDS,
  OUTBOX_DEFAULT_MAX_ATTEMPTS,
  OUTBOX_DELIVERED_RETENTION_DAYS,
} from '../../constants';
import { computeBackoffSeconds, resolveExecutor, withTransaction } from '../../helpers';
import type { PlatformExecutor, PlatformTransaction } from '../../types';

export {
  OUTBOX_DEFAULT_LEASE_SECONDS as OUTBOX_LEASE_SECONDS,
  OUTBOX_DEFAULT_MAX_ATTEMPTS as OUTBOX_MAX_ATTEMPTS,
  OUTBOX_DELIVERED_RETENTION_DAYS,
};
/**
 * Seconds to wait before retrying after `attempts` failed attempts: 30s × 2^(n-1), capped at 1h.
 */
export function backoffSeconds(attempts: number): number {
  return computeBackoffSeconds(attempts);
}

export interface ClaimedOutboxRow {
  readonly row: OutboxRow;
  readonly leaseToken: string;
}

export interface OutboxEnqueueInput {
  readonly id: string;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
  readonly nextAttemptAt?: Date;
}

export interface OutboxClaimOptions {
  readonly now: Date;
  readonly leaseToken: string;
  readonly limit?: number;
  readonly leaseSeconds?: number;
}

export interface OutboxMarkProcessedInput {
  readonly id: string;
  readonly leaseToken: string;
  readonly processedAt: Date;
}

export interface OutboxMarkFailedInput {
  readonly id: string;
  readonly leaseToken: string;
  readonly attempts: number;
  readonly error: string;
  readonly now: Date;
  readonly maxAttempts?: number;
}

export interface OutboxMarkFailedResult {
  readonly updated: boolean;
  readonly exhausted: boolean;
}

function leasedCondition(id: string, leaseToken: string) {
  return and(eq(outbox.id, id), eq(outbox.leaseToken, leaseToken), eq(outbox.status, 'processing'));
}

/**
 * Enqueues an outbox message inside the caller's transaction.
 * Duplicate `id` values are ignored so enqueueing is idempotent.
 */
export async function enqueue(
  tx: PlatformTransaction,
  input: OutboxEnqueueInput,
): Promise<{ readonly enqueued: boolean }> {
  const inserted = await tx
    .insert(outbox)
    .values({
      id: input.id,
      kind: input.kind,
      payload: input.payload,
      ...(input.nextAttemptAt ? { nextAttemptAt: input.nextAttemptAt } : {}),
    })
    .onConflictDoNothing()
    .returning({ id: outbox.id });
  return { enqueued: inserted.length > 0 };
}

/**
 * Claims pending due rows (or expired processing leases) using `FOR UPDATE SKIP LOCKED`.
 * Increments `attempts` on claim and assigns `leaseToken` until `now + leaseSeconds`.
 */
export async function claimPending(
  executor: PlatformExecutor,
  options: OutboxClaimOptions,
): Promise<OutboxRow[]> {
  const limit = options.limit ?? DEFAULT_CLAIM_LIMIT;
  const leaseSeconds = options.leaseSeconds ?? OUTBOX_DEFAULT_LEASE_SECONDS;
  const leaseUntil = new Date(options.now.getTime() + leaseSeconds * 1000);

  return withTransaction(executor, async (tx) => {
    const due = await tx
      .select({ id: outbox.id })
      .from(outbox)
      .where(
        or(
          and(eq(outbox.status, 'pending'), lte(outbox.nextAttemptAt, options.now)),
          and(eq(outbox.status, 'processing'), lt(outbox.leaseUntil, options.now)),
        ),
      )
      .orderBy(asc(outbox.nextAttemptAt))
      .limit(limit)
      .for('update', { skipLocked: true });

    const claimed: OutboxRow[] = [];
    for (const candidate of due) {
      const rows = await tx
        .update(outbox)
        .set({
          status: 'processing',
          attempts: sql`${outbox.attempts} + 1`,
          leaseToken: options.leaseToken,
          leaseUntil,
        })
        .where(eq(outbox.id, candidate.id))
        .returning();
      const row = rows.at(0);
      if (row) claimed.push(row);
    }
    return claimed;
  });
}

/**
 * Marks a leased outbox row delivered. Returns `false` if the lease was lost.
 */
export async function markProcessed(
  executor: PlatformExecutor,
  input: OutboxMarkProcessedInput,
): Promise<boolean> {
  const rows = await executor
    .update(outbox)
    .set({
      status: 'delivered',
      deliveredAt: input.processedAt,
      leaseToken: null,
      leaseUntil: null,
    })
    .where(leasedCondition(input.id, input.leaseToken))
    .returning({ id: outbox.id });
  return rows.length > 0;
}

/**
 * Records a failed delivery attempt on a leased outbox row.
 * Re-queues with exponential backoff until `maxAttempts` is reached, then marks `exhausted`.
 */
export async function markFailed(
  executor: PlatformExecutor,
  input: OutboxMarkFailedInput,
): Promise<OutboxMarkFailedResult> {
  const maxAttempts = input.maxAttempts ?? OUTBOX_DEFAULT_MAX_ATTEMPTS;
  const exhausted = input.attempts >= maxAttempts;
  const nextAttemptAt = exhausted
    ? undefined
    : new Date(input.now.getTime() + computeBackoffSeconds(input.attempts) * 1000);

  const rows = await executor
    .update(outbox)
    .set({
      status: exhausted ? 'exhausted' : 'pending',
      lastError: input.error.slice(0, MAX_LAST_ERROR_LENGTH),
      ...(nextAttemptAt ? { nextAttemptAt } : {}),
      leaseToken: null,
      leaseUntil: null,
    })
    .where(leasedCondition(input.id, input.leaseToken))
    .returning({ id: outbox.id });
  return { updated: rows.length > 0, exhausted };
}

/**
 * Claims one due row using the Postgres clock (`now()`), assigning a generated lease token.
 * Returns `null` when no row is currently due.
 */
export async function claimNext(executor?: PlatformExecutor): Promise<ClaimedOutboxRow | null> {
  const exec = await resolveExecutor(executor);
  const leaseToken = randomUUID();
  return withTransaction(exec, async (tx) => {
    const dueRows = await tx
      .select({ id: outbox.id })
      .from(outbox)
      .where(
        or(
          and(eq(outbox.status, 'pending'), sql`${outbox.nextAttemptAt} <= now()`),
          and(eq(outbox.status, 'processing'), sql`${outbox.leaseUntil} < now()`),
        ),
      )
      .orderBy(asc(outbox.nextAttemptAt))
      .limit(1)
      .for('update', { skipLocked: true });
    const due = dueRows.at(0);
    if (!due) return null;

    const updatedRows = await tx
      .update(outbox)
      .set({
        status: 'processing',
        attempts: sql`${outbox.attempts} + 1`,
        leaseToken,
        leaseUntil: sql`now() + make_interval(secs => ${OUTBOX_DEFAULT_LEASE_SECONDS})`,
      })
      .where(eq(outbox.id, due.id))
      .returning();
    const row = updatedRows.at(0);
    assertInvariant(row, `Outbox row "${due.id}" disappeared during claim`);
    return { row, leaseToken };
  });
}

/**
 * Marks a leased outbox row delivered using the Postgres clock (`now()`).
 * Returns `false` when the lease was lost.
 */
export async function markDelivered(
  id: string,
  leaseToken: string,
  executor?: PlatformExecutor,
): Promise<boolean> {
  const exec = await resolveExecutor(executor);
  const rows = await exec
    .update(outbox)
    .set({ status: 'delivered', deliveredAt: sql`now()`, leaseToken: null, leaseUntil: null })
    .where(leasedCondition(id, leaseToken))
    .returning({ id: outbox.id });
  return rows.length > 0;
}

/**
 * Marks a leased outbox row terminally expired without sending.
 * Returns `false` when the lease was lost.
 */
export async function markExpired(
  id: string,
  leaseToken: string,
  executor?: PlatformExecutor,
): Promise<boolean> {
  const exec = await resolveExecutor(executor);
  const rows = await exec
    .update(outbox)
    .set({ status: 'expired', leaseToken: null, leaseUntil: null })
    .where(leasedCondition(id, leaseToken))
    .returning({ id: outbox.id });
  return rows.length > 0;
}

/**
 * Records a failed delivery attempt using the Postgres clock (`now()`), scheduling
 * exponential backoff or marking the row `exhausted` at `OUTBOX_DEFAULT_MAX_ATTEMPTS`.
 */
export async function markAttemptFailed(
  id: string,
  leaseToken: string,
  attempts: number,
  error: string,
  executor?: PlatformExecutor,
): Promise<boolean> {
  const exec = await resolveExecutor(executor);
  const exhausted = attempts >= OUTBOX_DEFAULT_MAX_ATTEMPTS;
  const rows = await exec
    .update(outbox)
    .set({
      status: exhausted ? 'exhausted' : 'pending',
      lastError: error.slice(0, MAX_LAST_ERROR_LENGTH),
      nextAttemptAt: exhausted
        ? sql`${outbox.nextAttemptAt}`
        : sql`now() + make_interval(secs => ${computeBackoffSeconds(attempts)})`,
      leaseToken: null,
      leaseUntil: null,
    })
    .where(leasedCondition(id, leaseToken))
    .returning({ id: outbox.id });
  return rows.length > 0;
}

/**
 * Deletes `delivered` rows older than `OUTBOX_DELIVERED_RETENTION_DAYS`.
 */
export async function purgeDelivered(executor?: PlatformExecutor): Promise<number> {
  const exec = await resolveExecutor(executor);
  const rows = await exec
    .delete(outbox)
    .where(
      and(
        eq(outbox.status, 'delivered'),
        lt(
          outbox.deliveredAt,
          sql`now() - make_interval(days => ${OUTBOX_DELIVERED_RETENTION_DAYS})`,
        ),
      ),
    )
    .returning({ id: outbox.id });
  return rows.length;
}

/**
 * Counts outbox rows grouped by status, zero-filling statuses with no rows.
 */
export async function countByStatus(
  executor?: PlatformExecutor,
): Promise<Record<OutboxStatus, number>> {
  const exec = await resolveExecutor(executor);
  const rows = await exec
    .select({ status: outbox.status, count: sql<number>`cast(count(*) as integer)` })
    .from(outbox)
    .groupBy(outbox.status);
  const counts = Object.fromEntries(OUTBOX_STATUSES.map((status) => [status, 0])) as Record<
    OutboxStatus,
    number
  >;
  for (const row of rows) {
    counts[row.status] = row.count;
  }
  return counts;
}

/**
 * Fetches a single outbox row by ID, or `null` when absent.
 */
export async function getById(id: string, executor?: PlatformExecutor): Promise<OutboxRow | null> {
  const exec = await resolveExecutor(executor);
  const rows = await exec.select().from(outbox).where(eq(outbox.id, id));
  return rows.at(0) ?? null;
}

/**
 * Lists exhausted outbox rows ordered newest first.
 */
export async function listExhausted(limit = 50, executor?: PlatformExecutor): Promise<OutboxRow[]> {
  const exec = await resolveExecutor(executor);
  return exec
    .select()
    .from(outbox)
    .where(eq(outbox.status, 'exhausted'))
    .orderBy(desc(outbox.createdAt))
    .limit(limit);
}

/**
 * Re-queues an exhausted outbox row with a fresh attempt budget.
 */
export async function requeueExhausted(id: string, executor?: PlatformExecutor): Promise<boolean> {
  const exec = await resolveExecutor(executor);
  const rows = await exec
    .update(outbox)
    .set({ status: 'pending', attempts: 0, nextAttemptAt: sql`now()` })
    .where(and(eq(outbox.id, id), eq(outbox.status, 'exhausted')))
    .returning({ id: outbox.id });
  return rows.length > 0;
}
