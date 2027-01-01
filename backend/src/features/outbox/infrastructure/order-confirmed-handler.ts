import { ORDER_CONFIRMED_KIND } from '@findeg/orders';
import type { OutboxHandler } from '../domain/types';
import type { StructuredLogWriter } from './EmailProvider';

function defaultWriteLog(line: string): void {
  process.stdout.write(`${line}\n`);
}

/**
 * Consumes `order.confirmed` v1 `{ orderId }` and emits a structured JSON log containing
 * strictly `{ eventId, kind, orderId }` with zero PII.
 */
export function createOrderConfirmedHandler(
  writeLog: StructuredLogWriter = defaultWriteLog,
): OutboxHandler {
  return (payload, { rowId }) => {
    const orderId = Number(payload.orderId);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return Promise.reject(
        new Error(`Invalid order.confirmed orderId: ${String(payload.orderId)}`),
      );
    }
    writeLog(
      JSON.stringify({
        eventId: rowId,
        kind: ORDER_CONFIRMED_KIND,
        orderId,
      }),
    );
    return Promise.resolve('delivered');
  };
}
