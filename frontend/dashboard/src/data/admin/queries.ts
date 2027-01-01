/**
 * Admin Queries (Dashboard Data Layer)
 *
 * Uncached staff reads for audit logs, outbox health, and dashboard stats.
 */
import 'server-only';
import { createAdministrationServices } from '@/lib/administration';
import type { AuditLogEntry } from '@findeg/backend/features/audit';
import { countExhaustedOutbox, listExhaustedOutbox } from '@findeg/backend/features/outbox';

export async function getCatalogHealthStats() {
  const { dashboard } = createAdministrationServices();
  return dashboard.getCatalogHealthStats();
}

export async function getCategoryProductDistribution() {
  const { dashboard } = createAdministrationServices();
  return dashboard.getCategoryProductDistribution();
}

export async function getExhaustedOutboxHealth() {
  const [exhaustedOutbox, exhaustedCount] = await Promise.all([
    listExhaustedOutbox(),
    countExhaustedOutbox(),
  ]);

  return { exhaustedOutbox, exhaustedCount };
}

export async function getRecentActivity(options?: { limit?: number; entityTypes?: string[] }) {
  const { auditLog } = createAdministrationServices();
  const logs = await auditLog.getRecentActivity({
    limit: options?.limit || 10,
    entityTypes: options?.entityTypes,
  });
  return logs || [];
}

export async function getDashboardData() {
  const { dashboard } = createAdministrationServices();
  return dashboard.getDashboardStats();
}

export async function getAuditLogs(options?: {
  entityType?: string;
  action?: string;
  entityId?: string;
  limit?: number;
  offset?: number;
}): Promise<{ data: AuditLogEntry[]; total: number }> {
  const { auditLog } = createAdministrationServices();
  const logs = await auditLog.getRecentActivity({ limit: options?.limit || 50 });

  let filteredLogs = logs || [];
  if (options?.entityType) {
    filteredLogs = filteredLogs.filter(
      (log: AuditLogEntry) => log.entityType === options.entityType,
    );
  }
  if (options?.action) {
    filteredLogs = filteredLogs.filter((log: AuditLogEntry) => log.action === options.action);
  }
  if (options?.entityId) {
    filteredLogs = filteredLogs.filter(
      (log: AuditLogEntry) => String(log.entityId) === options.entityId,
    );
  }

  const offset = options?.offset || 0;
  const limit = options?.limit || 50;
  const paginatedLogs = filteredLogs.slice(offset, offset + limit);

  return {
    data: paginatedLogs,
    total: filteredLogs.length,
  };
}
