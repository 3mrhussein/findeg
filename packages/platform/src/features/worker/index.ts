import { randomUUID } from 'node:crypto';
import type { OutboxRow, TimerRow } from '@findeg/db/schema/platform';
import { assertInvariant } from '@findeg/domain-errors';
import { DEFAULT_CLAIM_LIMIT } from '../../constants';
import {
  claimPending as claimPendingOutbox,
  markExpired as markOutboxExpired,
  markFailed as markOutboxFailed,
  markProcessed as markOutboxProcessed,
} from '../outbox';
import {
  claimDue as claimDueTimers,
  markCompleted as markTimerCompleted,
  markFailed as markTimerFailed,
} from '../timers';
import type { PlatformExecutor } from '../../types';

export const DEFAULT_WORKER_POLL_INTERVAL_MS = 2_000;

export type WorkerOutboxHandlerOutcome = 'delivered' | 'expired';
export type WorkerOutboxHandler = (row: OutboxRow) => Promise<WorkerOutboxHandlerOutcome>;
export type WorkerTimerHandler = (row: TimerRow) => Promise<void>;
export type WorkerLogWriter = (line: string) => void;

export interface WorkerTickInput {
  readonly db: PlatformExecutor;
  readonly now: Date;
  readonly workerId: string;
  readonly outboxHandlers: Readonly<Record<string, WorkerOutboxHandler | undefined>>;
  readonly timerHandlers: Readonly<Record<string, WorkerTimerHandler | undefined>>;
  readonly outboxBatchSize?: number;
  readonly timerBatchSize?: number;
  readonly leaseTokenFactory?: () => string;
}

export interface WorkerTickResult {
  readonly outbox: {
    readonly claimed: number;
    readonly processed: number;
    readonly expired: number;
    readonly failed: number;
    readonly exhausted: number;
  };
  readonly timers: {
    readonly claimed: number;
    readonly completed: number;
    readonly failed: number;
    readonly retried: number;
  };
}

export interface StartWorkerOptions {
  readonly db: PlatformExecutor;
  readonly workerId?: string;
  readonly pollIntervalMs?: number;
  readonly outboxBatchSize?: number;
  readonly timerBatchSize?: number;
  readonly outboxHandlers: Readonly<Record<string, WorkerOutboxHandler | undefined>>;
  readonly timerHandlers: Readonly<Record<string, WorkerTimerHandler | undefined>>;
  readonly now?: () => Date;
  readonly onStart?: (workerId: string) => Promise<void> | void;
  readonly onTick?: (result: WorkerTickResult) => void;
  readonly onError?: (error: unknown) => void;
  readonly writeLog?: WorkerLogWriter;
}

export interface RunningWorker {
  readonly workerId: string;
  stop(): Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeErrorMetadata(error: unknown): {
  errorName: string;
  errorCode?: string | number;
} {
  const errorName = error instanceof Error ? error.name : 'UnknownError';
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { code?: unknown; cause?: { code?: unknown } };
    const code = candidate.code ?? candidate.cause?.code;
    if (typeof code === 'string' || typeof code === 'number') {
      return { errorName, errorCode: code };
    }
  }
  return { errorName };
}

function defaultWriteLog(line: string): void {
  process.stdout.write(`${line}\n`);
}

/**
 * Computes a deterministic interval-aligned dedupe key so recurring timers remain idempotent
 * per slot while scheduling cleanly across future slots despite `timers.dedupe_key` uniqueness.
 */
export function recurringTimerDedupeKey(kind: string, runAt: Date, intervalMs: number): string {
  assertInvariant(
    Number.isFinite(intervalMs) && intervalMs > 0,
    'intervalMs must be a positive finite number',
  );
  const slot = Math.floor(runAt.getTime() / intervalMs);
  return `${kind}:${String(slot)}`;
}

/**
 * Executes one single worker tick draining due `platform.outbox` rows and `platform.timers` rows.
 * Web requests never invoke this entrypoint (ADR-0022).
 */
export async function runWorkerTick(input: WorkerTickInput): Promise<WorkerTickResult> {
  const leaseToken = (input.leaseTokenFactory ?? randomUUID)();
  const outboxRows = await claimPendingOutbox(input.db, {
    now: input.now,
    leaseToken,
    limit: input.outboxBatchSize ?? DEFAULT_CLAIM_LIMIT,
  });

  let outboxProcessed = 0;
  let outboxExpired = 0;
  let outboxFailed = 0;
  let outboxExhausted = 0;

  for (const row of outboxRows) {
    const handler = input.outboxHandlers[row.kind];
    if (!handler) {
      const outcome = await markOutboxFailed(input.db, {
        id: row.id,
        leaseToken,
        attempts: row.attempts,
        error: `No outbox handler registered for kind "${row.kind}"`,
        now: input.now,
      });
      if (outcome.exhausted) outboxExhausted += 1;
      else outboxFailed += 1;
      continue;
    }

    try {
      const outcome = await handler(row);
      if (outcome === 'expired') {
        const updated = await markOutboxExpired(row.id, leaseToken, input.db);
        if (updated) outboxExpired += 1;
      } else {
        const updated = await markOutboxProcessed(input.db, {
          id: row.id,
          leaseToken,
          processedAt: input.now,
        });
        if (updated) outboxProcessed += 1;
      }
    } catch (error) {
      const outcome = await markOutboxFailed(input.db, {
        id: row.id,
        leaseToken,
        attempts: row.attempts,
        error: errorMessage(error),
        now: input.now,
      });
      if (outcome.exhausted) outboxExhausted += 1;
      else outboxFailed += 1;
    }
  }

  const timerRows = await claimDueTimers(input.db, {
    now: input.now,
    workerId: input.workerId,
    limit: input.timerBatchSize ?? DEFAULT_CLAIM_LIMIT,
  });

  let timersCompleted = 0;
  let timersFailed = 0;
  let timersRetried = 0;

  for (const row of timerRows) {
    const handler = input.timerHandlers[row.kind];
    if (!handler) {
      const outcome = await markTimerFailed(input.db, {
        id: row.id,
        workerId: input.workerId,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        error: `No timer handler registered for kind "${row.kind}"`,
        now: input.now,
      });
      if (outcome.failed) timersFailed += 1;
      else timersRetried += 1;
      continue;
    }

    try {
      await handler(row);
      const updated = await markTimerCompleted(input.db, {
        id: row.id,
        workerId: input.workerId,
        completedAt: input.now,
      });
      if (updated) timersCompleted += 1;
    } catch (error) {
      const outcome = await markTimerFailed(input.db, {
        id: row.id,
        workerId: input.workerId,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        error: errorMessage(error),
        now: input.now,
      });
      if (outcome.failed) timersFailed += 1;
      else timersRetried += 1;
    }
  }

  return {
    outbox: {
      claimed: outboxRows.length,
      processed: outboxProcessed,
      expired: outboxExpired,
      failed: outboxFailed,
      exhausted: outboxExhausted,
    },
    timers: {
      claimed: timerRows.length,
      completed: timersCompleted,
      failed: timersFailed,
      retried: timersRetried,
    },
  };
}

/**
 * Starts the long-running worker poll loop around `runWorkerTick` with non-overlapping ticks,
 * non-PII readiness/shutdown logs, error resilience, and graceful shutdown.
 */
export async function startWorker(options: StartWorkerOptions): Promise<RunningWorker> {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_WORKER_POLL_INTERVAL_MS;
  assertInvariant(
    Number.isFinite(pollIntervalMs) && pollIntervalMs > 0,
    'pollIntervalMs must be a positive finite number',
  );
  const workerId = options.workerId ?? `worker-${randomUUID()}`;
  const now = options.now ?? (() => new Date());
  const writeLog = options.writeLog ?? defaultWriteLog;

  await options.onStart?.(workerId);

  let stopping = false;
  let sleepTimer: ReturnType<typeof setTimeout> | null = null;
  let wakeSleep: (() => void) | null = null;
  let stopPromise: Promise<void> | null = null;

  const sleep = () =>
    new Promise<void>((resolve) => {
      if (stopping) {
        resolve();
        return;
      }
      wakeSleep = () => {
        if (sleepTimer) {
          clearTimeout(sleepTimer);
          sleepTimer = null;
        }
        wakeSleep = null;
        resolve();
      };
      sleepTimer = setTimeout(() => {
        sleepTimer = null;
        wakeSleep = null;
        resolve();
      }, pollIntervalMs);
    });

  const loop = async () => {
    while (!stopping) {
      try {
        const result = await runWorkerTick({
          db: options.db,
          now: now(),
          workerId,
          outboxHandlers: options.outboxHandlers,
          timerHandlers: options.timerHandlers,
          outboxBatchSize: options.outboxBatchSize,
          timerBatchSize: options.timerBatchSize,
        });
        options.onTick?.(result);
      } catch (error) {
        if (options.onError) {
          options.onError(error);
        } else {
          writeLog(
            JSON.stringify({
              event: 'worker.tick_error',
              workerId,
              ...safeErrorMetadata(error),
            }),
          );
        }
      }
      await sleep();
    }
  };

  writeLog(JSON.stringify({ event: 'worker.ready', workerId, pollIntervalMs }));
  const loopPromise = loop();

  return {
    workerId,
    stop() {
      if (!stopPromise) {
        stopping = true;
        wakeSleep?.();
        stopPromise = loopPromise.then(() => {
          writeLog(JSON.stringify({ event: 'worker.stopped', workerId }));
        });
      }
      return stopPromise;
    },
  };
}
