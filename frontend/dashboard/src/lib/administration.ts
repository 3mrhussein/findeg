import 'server-only';
/** Dashboard composition wires infrastructure adapters into context services. */
import type { IAdminInventoryService } from '@findeg/inventory/types';
import type { IAdminSchoolSupplyListService } from '@findeg/school-lists/types';
import { createAuditLogService, type IAuditLogService } from '@findeg/backend/features/audit';
import { createAdminInventoryService } from '@findeg/inventory';
import { createAdminSchoolSupplyListService } from '@findeg/school-lists';
import { AdminDashboardService, type IAdminDashboardService } from './dashboard-service';
import { schoolListPorts } from './partner-services';

/**
 * Create administration services with remaining service-based contexts wired.
 * Catalogue commands & queries are called directly from `@findeg/catalog`.
 */
export function createAdministrationServices(): AdministrationServices {
  const auditLogService = createAuditLogService();
  const adminSchoolSupplyListService = createAdminSchoolSupplyListService(schoolListPorts);

  return {
    inventory: createAdminInventoryService(auditLogService),
    dashboard: new AdminDashboardService(),
    auditLog: auditLogService,
    schoolSupplyLists: adminSchoolSupplyListService,
  };
}

export interface AdministrationServices {
  inventory: IAdminInventoryService;
  dashboard: IAdminDashboardService;
  auditLog: IAuditLogService;
  schoolSupplyLists: IAdminSchoolSupplyListService;
}
