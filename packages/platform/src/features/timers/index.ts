import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { assertInvariant } from '@findeg/domain-errors';
import { timers, type TimerRow } from '@findeg/db/schema/platform';
import {
  DEFAULT_CLAIM_LIMIT,
  MAX_LAST_ERROR_LENGTH,
  TIMER_DEFAULT_MAX_ATTEMPTS,
} from '../../constants';
import { computeBackoffSeconds, withTransaction } from '../../helpers';
import type { PlatformExecutor } from '../../types';

export interface TimerScheduleInput {
  readonly kind: string;
  readonly runAt: Date;
  readonly now: Date;
  readonly payload?: Record<string, unknown>;
  readonly dedupeKey?: string | null;
  readonly maxAttempts?: number;
}

export interface TimerCancelInput {
  readonly id?: number;
  readonly dedupeKey?: string;
  readonly now: Date;
}

export interface TimerClaimOptions {
  readonly now: Date;
  readonly workerId: string;
  readonly limit?: number;
}

export interface TimerMarkCompletedInput {
  readonly id: number;
  readonly workerId: string;
  readonly completedAt: Date;
}

export interface TimerMarkFailedInput {
  readonly id: number;
  readonly workerId: string;
  readonly attempts: number;
  readonly maxAttempts: number;
  readonly error: string;
  readonly now: Date;
  readonly retryAt?: Date;
}

export interface TimerMarkFailedResult {
  readonly updated: boolean;
  readonly failed: boolean;
}

function claimedCondition(id: number, workerId: string) {
  return and(eq(timers.id, id), eq(timers.claimedBy, workerId), eq(timers.status, 'claimed'));
}

/**
 * Schedules a durable timer row. When `dedupeKey` already exists, ignores the duplicate
 * and returns `null`.
 */
export async function schedule(
  executor: PlatformExecutor,
  input: TimerScheduleInput,
): Promise<TimerRow | null> {
  const rows = await executor
    .insert(timers)
    .values({
      kind: input.kind,
      dedupeKey: input.dedupeKey ?? null,
      payload: input.payload ?? {},
      runAt: input.runAt,
      status: 'pending',
      attempts: 0,
      maxAttempts: input.maxAttempts ?? TIMER_DEFAULT_MAX_ATTEMPTS,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoNothing({ target: timers.dedupeKey })
    .returning();
  return rows[0] ?? null;
}

/**
 * Cancels a pending timer by `id` or `dedupeKey`. Returns `false` if no pending row matched.
 */
export async function cancel(
  executor: PlatformExecutor,
  input: TimerCancelInput,
): Promise<boolean> {
  assertInvariant(
    input.id !== undefined || input.dedupeKey !== undefined,
    'timers.cancel requires either id or dedupeKey',
  );
  const matcher =
    input.id !== undefined ? eq(timers.id, input.id) : eq(timers.dedupeKey, input.dedupeKey ?? '');
  const rows = await executor
    .update(timers)
    .set({ status: 'cancelled', updatedAt: input.now })
    .where(and(eq(timers.status, 'pending'), matcher))
    .returning({ id: timers.id });
  return rows.length > 0;
}

/**
 * Claims due pending timers ordered by `runAt` using `FOR UPDATE SKIP LOCKED`.
 */
export async function claimDue(
  executor: PlatformExecutor,
  options: TimerClaimOptions,
): Promise<TimerRow[]> {
  const limit = options.limit ?? DEFAULT_CLAIM_LIMIT;
  return withTransaction(executor, async (tx) => {
    const due = await tx
      .select({ id: timers.id })
      .from(timers)
      .where(and(eq(timers.status, 'pending'), lte(timers.runAt, options.now)))
      .orderBy(asc(timers.runAt))
      .limit(limit)
      .for('update', { skipLocked: true });

    const claimed: TimerRow[] = [];
    for (const candidate of due) {
      const rows = await tx
        .update(timers)
        .set({
          status: 'claimed',
          attempts: sql`${timers.attempts} + 1`,
          claimedAt: options.now,
          claimedBy: options.workerId,
          updatedAt: options.now,
        })
        .where(eq(timers.id, candidate.id))
        .returning();
      const row = rows.at(0);
      if (row) claimed.push(row);
    }
    return claimed;
  });
}

/**
 * Marks a claimed timer completed. Returns `false` if ownership no longer matches.
 */
export async function markCompleted(
  executor: PlatformExecutor,
  input: TimerMarkCompletedInput,
): Promise<boolean> {
  const rows = await executor
    .update(timers)
    .set({
      status: 'completed',
      completedAt: input.completedAt,
      updatedAt: input.completedAt,
    })
    .where(claimedCondition(input.id, input.workerId))
    .returning({ id: timers.id });
  return rows.length > 0;
}

/**
 * Records a timer execution failure, scheduling a retry with backoff or marking `failed`.
 */
export async function markFailed(
  executor: PlatformExecutor,
  input: TimerMarkFailedInput,
): Promise<TimerMarkFailedResult> {
  const failed = input.attempts >= input.maxAttempts;
  const retryAt =
    input.retryAt ?? new Date(input.now.getTime() + computeBackoffSeconds(input.attempts) * 1000);

  const rows = await executor
    .update(timers)
    .set({
      status: failed ? 'failed' : 'pending',
      lastError: input.error.slice(0, MAX_LAST_ERROR_LENGTH),
      ...(failed ? {} : { runAt: retryAt, claimedAt: null, claimedBy: null }),
      updatedAt: input.now,
    })
    .where(claimedCondition(input.id, input.workerId))
    .returning({ id: timers.id });
  return { updated: rows.length > 0, failed };
}
