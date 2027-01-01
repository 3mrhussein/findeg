import { hostname } from 'node:os';
import { connection, db } from '@findeg/db/connection';
import { assertSyntheticDataMarker } from '@findeg/platform';
import { parsePollIntervalMs, startBackgroundWorker } from './runtime';

function writeLog(line: string): void {
  process.stdout.write(`${line}\n`);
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

async function main(): Promise<void> {
  const workerId = process.env.WORKER_ID || `${hostname()}-${String(process.pid)}`;
  const pollIntervalMs = parsePollIntervalMs(process.env.WORKER_POLL_INTERVAL_MS);

  const worker = await startBackgroundWorker({
    db,
    workerId,
    pollIntervalMs,
    writeLog,
    onBeforeStart: (executor) => assertSyntheticDataMarker(executor, process.env.APP_ENV),
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    writeLog(JSON.stringify({ event: 'worker.shutdown', workerId, signal }));
    void worker
      .stop()
      .then(() => connection.end({ timeout: 5 }))
      .then(() => {
        process.exit(0);
      })
      .catch((error: unknown) => {
        writeLog(
          JSON.stringify({
            event: 'worker.shutdown_error',
            workerId,
            ...safeErrorMetadata(error),
          }),
        );
        process.exit(1);
      });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error: unknown) => {
  writeLog(JSON.stringify({ event: 'worker.fatal', ...safeErrorMetadata(error) }));
  void connection.end({ timeout: 2 }).finally(() => {
    process.exit(1);
  });
});
