import { and, asc, eq, lt, lte, or, sql } from 'drizzle-orm';
import { outbox, type OutboxRow } from '@findeg/db/schema/platform';
import {
  DEFAULT_CLAIM_LIMIT,
  MAX_LAST_ERROR_LENGTH,
  OUTBOX_DEFAULT_LEASE_SECONDS,
  OUTBOX_DEFAULT_MAX_ATTEMPTS,
} from '../../constants';
import { computeBackoffSeconds, withTransaction } from '../../helpers';
import type { PlatformExecutor, PlatformTransaction } from '../../types';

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
