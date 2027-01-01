import { and, desc, eq } from 'drizzle-orm';
import { auditLog, type AuditLog } from '@findeg/db/schema/platform';
import { resolveExecutor } from '../../helpers';
import type { PlatformExecutor, PlatformTransaction } from '../../types';

export interface AuditRecordInput {
  readonly adminUserId?: number | null;
  readonly entityType: string;
  readonly entityId: string;
  readonly action: string;
  readonly oldValues?: unknown;
  readonly newValues?: unknown;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly createdAt?: Date;
}

/**
 * Appends an immutable entry to `platform.audit_log` inside the caller's transaction.
 */
export async function record(tx: PlatformTransaction, input: AuditRecordInput): Promise<AuditLog> {
  const rows = await tx
    .insert(auditLog)
    .values({
      adminUserId: input.adminUserId ?? null,
      entityType: input.entityType,
      entityId: input.entityId,
      action: input.action,
      oldValues: input.oldValues ?? null,
      newValues: input.newValues ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      ...(input.createdAt ? { createdAt: input.createdAt } : {}),
    })
    .returning();
  const entry = rows.at(0);
  if (!entry) {
    throw new Error('Failed to insert platform.audit_log record');
  }
  return entry;
}

/**
 * Lists audit log entries for a given entity ordered newest first.
 */
export async function listByEntity(
  entityType: string,
  entityId: string,
  executor?: PlatformExecutor,
): Promise<AuditLog[]> {
  const exec = await resolveExecutor(executor);
  return exec
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.entityType, entityType), eq(auditLog.entityId, entityId)))
    .orderBy(desc(auditLog.createdAt), desc(auditLog.id));
}
