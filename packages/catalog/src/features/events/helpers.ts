import { audit, outbox } from '@findeg/platform';
import type { CatalogTransaction } from '../../helpers/database';
import { CATALOG_CHANGED_KIND } from './constants';
import type {
  CatalogChangedScope,
  EnqueueCatalogChangedInput,
  RecordCatalogMutationInput,
} from './types';

/**
 * Deterministic row id for a `catalog.changed` v1 outbox event.
 */
export function catalogChangedId(scope: CatalogChangedScope, key: string): string {
  return `${CATALOG_CHANGED_KIND}:${scope}:${key}`;
}

/**
 * Enqueues a `catalog.changed` v1 outbox message inside the caller's transaction.
 */
export async function enqueueCatalogChanged(
  tx: CatalogTransaction,
  input: EnqueueCatalogChangedInput,
): Promise<void> {
  const uniqueProductIds = [...new Set(input.productIds)].sort((a, b) => a - b);
  await outbox.enqueue(tx, {
    id: catalogChangedId(input.scope, input.eventKey),
    kind: CATALOG_CHANGED_KIND,
    payload: {
      scope: input.scope,
      productIds: uniqueProductIds,
    },
  });
}

/**
 * Records a non-PII `platform.audit_log` entry and enqueues `catalog.changed` v1
 * inside the same transaction. Defaults the outbox event key to `audit-<id>`.
 */
export async function recordCatalogMutation(
  tx: CatalogTransaction,
  input: RecordCatalogMutationInput,
): Promise<number> {
  const entry = await audit.record(tx, {
    adminUserId: input.actor.userId,
    entityType: input.entityType,
    entityId: input.entityId,
    action: input.action,
    ...(input.oldValues !== undefined ? { oldValues: input.oldValues } : {}),
    ...(input.newValues !== undefined ? { newValues: input.newValues } : {}),
    createdAt: input.now,
  });
  await enqueueCatalogChanged(tx, {
    scope: input.scope,
    productIds: input.productIds,
    eventKey: input.actor.eventKey ?? `audit-${String(entry.id)}`,
  });
  return entry.id;
}
