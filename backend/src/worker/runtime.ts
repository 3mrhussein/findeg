import { checkoutIdempotencyQueries } from '@findeg/orders';
import { outbox as platformOutbox, timers, type PlatformExecutor } from '@findeg/platform';
import {
  DEFAULT_WORKER_POLL_INTERVAL_MS,
  recurringTimerDedupeKey,
  runWorkerTick,
  startWorker,
  type RunningWorker,
  type WorkerLogWriter,
  type WorkerOutboxHandler,
  type WorkerTickResult,
  type WorkerTimerHandler,
} from '@findeg/platform/worker';
import { createOutboxHandlers, type OutboxHandlers, type OutboxOptions } from '../features/outbox';

export const OUTBOX_CLEANUP_TIMER_KIND = 'platform.cleanup.outbox-delivered';
export const CHECKOUT_IDEMPOTENCY_CLEANUP_TIMER_KIND = 'orders.cleanup.checkout-idempotency';
export const DEFAULT_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

export { DEFAULT_WORKER_POLL_INTERVAL_MS };

function defaultWriteLog(line: string): void {
  process.stdout.write(`${line}\n`);
}

/**
 * Parses `WORKER_POLL_INTERVAL_MS` safely, falling back to `DEFAULT_WORKER_POLL_INTERVAL_MS`.
 */
export function parsePollIntervalMs(raw: string | undefined): number {
  if (!raw || raw.trim() === '') return DEFAULT_WORKER_POLL_INTERVAL_MS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid WORKER_POLL_INTERVAL_MS: "${raw}"`);
  }
  return parsed;
}

/**
 * Adapts backend `OutboxHandlers` to the `@findeg/platform/worker` contract while preserving
 * `'delivered'` and `'expired'` outcomes.
 */
export function createWorkerOutboxHandlers(
  handlers: OutboxHandlers,
): Record<string, WorkerOutboxHandler> {
  return Object.fromEntries(
    Object.entries(handlers).map(([kind, handler]) => [
      kind,
      async (row) => handler(row.payload, { rowId: row.id, attempt: row.attempts }),
    ]),
  );
}

export interface CleanupTimerOptions {
  readonly db: PlatformExecutor;
  readonly now?: Date;
  readonly intervalMs?: number;
}

/**
 * Idempotently schedules both recurring cleanup timers for the current interval slot:
 * 1. Prune delivered `platform.outbox` rows older than 30 days.
 * 2. Prune `orders.checkout_idempotency` rows older than 24 hours.
 */
export async function ensureCleanupTimers(options: CleanupTimerOptions): Promise<void> {
  const now = options.now ?? new Date();
  const intervalMs = options.intervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS;

  for (const kind of [OUTBOX_CLEANUP_TIMER_KIND, CHECKOUT_IDEMPOTENCY_CLEANUP_TIMER_KIND]) {
    await timers.schedule(options.db, {
      kind,
      dedupeKey: recurringTimerDedupeKey(kind, now, intervalMs),
      runAt: now,
      now,
    });
  }
}

export interface WorkerTimerHandlersOptions {
  readonly db: PlatformExecutor;
  readonly intervalMs?: number;
  readonly now?: () => Date;
  readonly writeLog?: WorkerLogWriter;
  readonly purgeDeliveredOutbox?: (db: PlatformExecutor) => Promise<number>;
  readonly purgeCheckoutIdempotency?: () => Promise<number>;
}

/**
 * Builds the `platform.timers` handler map for both recurring cleanup jobs.
 * Each handler deletes expired rows, writes a non-PII structured JSON log, and schedules
 * the next interval slot via `timers.schedule`.
 */
export function createWorkerTimerHandlers(
  options: WorkerTimerHandlersOptions,
): Record<string, WorkerTimerHandler> {
  const intervalMs = options.intervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS;
  const now = options.now ?? (() => new Date());
  const writeLog = options.writeLog ?? defaultWriteLog;
  const purgeDeliveredOutbox =
    options.purgeDeliveredOutbox ?? ((db) => platformOutbox.purgeDelivered(db));
  const purgeCheckoutIdempotency =
    options.purgeCheckoutIdempotency ?? (() => checkoutIdempotencyQueries.purgeExpired());

  const runAndReschedule = (kind: string, run: () => Promise<number>): WorkerTimerHandler => {
    return async () => {
      const deleted = await run();
      writeLog(JSON.stringify({ event: 'worker.cleanup', kind, deleted }));
      const current = now();
      const nextRunAt = new Date(current.getTime() + intervalMs);
      await timers.schedule(options.db, {
        kind,
        dedupeKey: recurringTimerDedupeKey(kind, nextRunAt, intervalMs),
        runAt: nextRunAt,
        now: current,
      });
    };
  };

  return {
    [OUTBOX_CLEANUP_TIMER_KIND]: runAndReschedule(OUTBOX_CLEANUP_TIMER_KIND, () =>
      purgeDeliveredOutbox(options.db),
    ),
    [CHECKOUT_IDEMPOTENCY_CLEANUP_TIMER_KIND]: runAndReschedule(
      CHECKOUT_IDEMPOTENCY_CLEANUP_TIMER_KIND,
      purgeCheckoutIdempotency,
    ),
  };
}

export interface RunCleanupTimersOptions {
  readonly db: PlatformExecutor;
  readonly now?: Date;
  readonly intervalMs?: number;
  readonly workerId?: string;
  readonly writeLog?: WorkerLogWriter;
  readonly purgeDeliveredOutbox?: (db: PlatformExecutor) => Promise<number>;
  readonly purgeCheckoutIdempotency?: () => Promise<number>;
}

/**
 * Ensures cleanup timers are scheduled for the current slot and executes any due cleanup timers.
 */
export async function runCleanupTimers(
  options: RunCleanupTimersOptions,
): Promise<WorkerTickResult> {
  const now = options.now ?? new Date();
  const intervalMs = options.intervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS;

  await ensureCleanupTimers({ db: options.db, now, intervalMs });
  return runWorkerTick({
    db: options.db,
    now,
    workerId: options.workerId ?? 'worker-cleanup',
    outboxHandlers: {},
    timerHandlers: createWorkerTimerHandlers({
      db: options.db,
      intervalMs,
      now: () => now,
      writeLog: options.writeLog,
      purgeDeliveredOutbox: options.purgeDeliveredOutbox,
      purgeCheckoutIdempotency: options.purgeCheckoutIdempotency,
    }),
    timerBatchSize: 10,
  });
}

export interface StartBackgroundWorkerOptions {
  readonly db?: PlatformExecutor;
  readonly workerId?: string;
  readonly pollIntervalMs?: number;
  readonly cleanupIntervalMs?: number;
  readonly outboxBatchSize?: number;
  readonly timerBatchSize?: number;
  readonly now?: () => Date;
  readonly writeLog?: WorkerLogWriter;
  readonly outboxOptions?: OutboxOptions;
  readonly onBeforeStart?: (db: PlatformExecutor) => Promise<void> | void;
  readonly onTick?: (result: WorkerTickResult) => void;
  readonly onError?: (error: unknown) => void;
  readonly purgeDeliveredOutbox?: (db: PlatformExecutor) => Promise<number>;
  readonly purgeCheckoutIdempotency?: () => Promise<number>;
}

/**
 * Composition root for the standalone FindEg background worker process.
 * Sole drainer of `platform.outbox` and `platform.timers` (ADR-0022).
 */
export async function startBackgroundWorker(
  options: StartBackgroundWorkerOptions = {},
): Promise<RunningWorker> {
  const db = options.db ?? (await import('@findeg/db/connection')).db;
  const now = options.now ?? (() => new Date());
  const writeLog = options.writeLog ?? defaultWriteLog;
  const cleanupIntervalMs = options.cleanupIntervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS;

  const outboxHandlers = createWorkerOutboxHandlers(
    createOutboxHandlers({
      writeLog,
      ...options.outboxOptions,
    }),
  );
  const timerHandlers = createWorkerTimerHandlers({
    db,
    intervalMs: cleanupIntervalMs,
    now,
    writeLog,
    purgeDeliveredOutbox: options.purgeDeliveredOutbox,
    purgeCheckoutIdempotency: options.purgeCheckoutIdempotency,
  });

  return startWorker({
    db,
    workerId: options.workerId,
    pollIntervalMs:
      options.pollIntervalMs ?? parsePollIntervalMs(process.env.WORKER_POLL_INTERVAL_MS),
    outboxBatchSize: options.outboxBatchSize,
    timerBatchSize: options.timerBatchSize,
    outboxHandlers,
    timerHandlers,
    now,
    writeLog,
    onStart: async () => {
      await options.onBeforeStart?.(db);
      await ensureCleanupTimers({ db, now: now(), intervalMs: cleanupIntervalMs });
    },
    onTick: options.onTick,
    onError: options.onError,
  });
}
