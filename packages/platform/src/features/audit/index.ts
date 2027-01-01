import { and, count, desc, eq, gte, lte, type SQL } from 'drizzle-orm';
import { auditLog, type AuditLog } from '@findeg/db/schema/platform';
import { assertInvariant } from '@findeg/domain-errors';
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

export interface AuditLogFiltersInput {
  readonly page?: number;
  readonly limit?: number;
  readonly entityType?: string;
  readonly entityId?: string;
  readonly action?: string;
  readonly adminUserId?: number;
  readonly startDate?: Date;
  readonly endDate?: Date;
}

function buildAuditFilterConditions(filters?: AuditLogFiltersInput): SQL | undefined {
  const conditions: SQL[] = [];
  if (filters?.entityType) conditions.push(eq(auditLog.entityType, filters.entityType));
  if (filters?.entityId) conditions.push(eq(auditLog.entityId, filters.entityId));
  if (filters?.action) conditions.push(eq(auditLog.action, filters.action));
  if (filters?.adminUserId !== undefined) {
    conditions.push(eq(auditLog.adminUserId, filters.adminUserId));
  }
  if (filters?.startDate) conditions.push(gte(auditLog.createdAt, filters.startDate));
  if (filters?.endDate) conditions.push(lte(auditLog.createdAt, filters.endDate));
  return conditions.length > 0 ? and(...conditions) : undefined;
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
 * Appends an immutable entry to `platform.audit_log` using an explicit executor
 * or the default database connection when omitted.
 */
export async function create(
  input: AuditRecordInput,
  executor?: PlatformExecutor,
): Promise<AuditLog> {
  const exec = await resolveExecutor(executor);
  const rows = await exec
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
      createdAt: input.createdAt ?? new Date(),
    })
    .returning();
  const entry = rows.at(0);
  assertInvariant(entry, 'Failed to insert platform.audit_log record');
  return entry;
}

/**
 * Queries `platform.audit_log` with filtering and pagination (zero cross-schema joins).
 */
export async function getAll(
  filters?: AuditLogFiltersInput,
  executor?: PlatformExecutor,
): Promise<{ logs: AuditLog[]; total: number }> {
  const exec = await resolveExecutor(executor);
  const page = Math.max(filters?.page || 1, 1);
  const limit = Math.min(Math.max(filters?.limit || 20, 1), 100);
  const where = buildAuditFilterConditions(filters);

  const countResult = await exec.select({ count: count() }).from(auditLog).where(where);
  const total = countResult[0]?.count ?? 0;

  const logs = await exec
    .select()
    .from(auditLog)
    .where(where)
    .orderBy(desc(auditLog.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);

  return { logs, total };
}

/**
 * Retrieves recent `platform.audit_log` entries with optional entity type filtering.
 */
export async function getRecent(
  limit = 10,
  entityTypes?: string[],
  executor?: PlatformExecutor,
): Promise<AuditLog[]> {
  const exec = await resolveExecutor(executor);
  const logs = await exec
    .select()
    .from(auditLog)
    .orderBy(desc(auditLog.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));

  if (entityTypes && entityTypes.length > 0) {
    return logs.filter((log) => entityTypes.includes(log.entityType));
  }
  return logs;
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
