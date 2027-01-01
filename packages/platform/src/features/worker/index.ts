import { randomUUID } from 'node:crypto';
import type { OutboxRow, TimerRow } from '@findeg/db/schema/platform';
import { DEFAULT_CLAIM_LIMIT } from '../../constants';
import {
  claimPending as claimPendingOutbox,
  markFailed as markOutboxFailed,
  markProcessed as markOutboxProcessed,
} from '../outbox';
import {
  claimDue as claimDueTimers,
  markCompleted as markTimerCompleted,
  markFailed as markTimerFailed,
} from '../timers';
import type { PlatformExecutor } from '../../types';

export type WorkerOutboxHandler = (row: OutboxRow) => Promise<void>;
export type WorkerTimerHandler = (row: TimerRow) => Promise<void>;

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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
      await handler(row);
      const updated = await markOutboxProcessed(input.db, {
        id: row.id,
        leaseToken,
        processedAt: input.now,
      });
      if (updated) outboxProcessed += 1;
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
