import { outbox, type PlatformTransaction } from '@findeg/platform';

/**
 * Writes an outbox message on the caller's transaction, so it commits or rolls back with the
 * business change. `id` must be derived from the business fact (`order.accepted:<orderId>`); enqueueing
 * the same id twice is a no-op. `payload` holds non-PII event fields only (ADR-0008).
 */
export async function enqueue(
  tx: PlatformTransaction,
  id: string,
  kind: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await outbox.enqueue(tx, { id, kind, payload });
}
