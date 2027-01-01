/**
 * Public entry point for `@findeg/partners`.
 *
 * Uses explicit named exports only (no wildcard re-exports) and stays connection-free on import:
 * `@findeg/db/connection` is loaded lazily only when callers omit an explicit database executor.
 */
import type { PartnerDatabase } from './features/partner-queries';
import type { EnqueueInvitation, IInvitationService } from './helpers/invitation/types';
import type { IPartnerService, PartnerSchoolProfilePort } from './helpers/partner/types';
import { InvitationService } from './features/invitations/index';
import type { IMembershipService } from './helpers/membership/types';
import { MembershipService } from './features/memberships/index';
import { PartnerService } from './features/partners/index';

export interface PartnerServices {
  partners: IPartnerService;
  invitations: IInvitationService;
  memberships: IMembershipService;
}

export interface PartnerMembershipDependencies {
  /** Defaults to the application's shared connection. */
  db?: PartnerDatabase;
  /** Source of "now"; inject a fake to control invitation expiry. Defaults to the system clock. */
  clock?: () => Date;
  /**
   * Invitation delivery (ADR-0008). Defaults to a no-op; callers wire it to the Outbox so the
   * email row commits with the invitation. Staff can always copy the link from the token that
   * `invite` / `resendInvitation` return.
   */
  enqueue?: EnqueueInvitation;
  /**
   * Port for `school_lists.partner_school_profiles` owned by `@findeg/school-lists`.
   * Temporarily defaults to a lazy `@findeg/db/queries/partners` adapter until #692 wires L7.
   */
  schoolProfilePort?: PartnerSchoolProfilePort;
}

export function createPartnerMembershipServices(
  dependencies: PartnerMembershipDependencies = {},
): PartnerServices {
  const { db, clock = () => new Date(), enqueue = () => {}, schoolProfilePort } = dependencies;
  // `@findeg/db/connection` opens the pool and validates env on import, so it is
  // only loaded on first use when no database is injected.
  const getDb = db
    ? () => Promise.resolve(db)
    : async () => (await import('@findeg/db/connection')).db;
  return {
    partners: new PartnerService(getDb, schoolProfilePort),
    invitations: new InvitationService(getDb, clock, enqueue),
    memberships: new MembershipService(getDb, clock),
  };
}

export {
  getBusinessPartnerByCode,
  getBusinessPartnerById,
  getBusinessPartnersByIds,
  listActiveSchoolPartners,
  lockBusinessPartnerForUpdate,
} from './features/partner-queries';
export type {
  BusinessPartnerRow,
  PartnerDatabase,
  PartnerExecutor,
  PartnerLockExecutor,
  PartnerReadExecutor,
  PartnerTransaction,
} from './features/partner-queries';

export type {
  EnqueueInvitation,
  IInvitationService,
  InvitationActor,
  InvitationDelivery,
  InvitationView,
  InviteError,
  InviteInput,
  IssuedInvitation,
  PartnerInvitation,
  PartnerInvitationMessage,
  PartnerRole,
  ResendError,
  RevokeError,
} from './helpers/invitation/types';
export type {
  BusinessPartner,
  ChangePartnerStatusError,
  CreatePartnerError,
  CreatePartnerInput,
  IPartnerService,
  PartnerActor,
  PartnerResult,
  PartnerSchoolProfilePort,
  PartnerSchoolProfileRow,
  ReadPartnerError,
  SavePartnerSchoolProfileError,
  SavePartnerSchoolProfileInput,
  StaffActor,
  UpdatePartnerError,
  UpdatePartnerInput,
  UpsertPartnerSchoolProfileInput,
} from './helpers/partner/types';
export type {
  AcceptInvitationError,
  IMembershipService,
  LeaveError,
  PartnerAction,
  PartnerContext,
  PartnerContextError,
  PartnerMember,
  PartnerMembership,
  PartnerSession,
  RequirePartnerRoleError,
  UpdateMembershipError,
  UpdateMembershipInput,
} from './helpers/membership/types';
export { PARTNER_ADMINISTRATOR } from '@findeg/domain';

export { createPartnerSalesServices } from './features/sales';
export type {
  AttributedOrderQueryFilter,
  AttributedOrderRow,
  AttributedOrderTotalsRow,
  AttributedSalesRow,
  PartnerSalesDependencies,
  PartnerSalesReadPort,
  PartnerSalesServices,
} from './features/sales';
export {
  canViewPartnerReports,
  type PartnerSalesResult,
  type PartnerSalesStaffActor,
} from './helpers/access/index';
export {
  type AttributedOrderStatus,
  type AttributedOrdersError,
  type AttributedOrdersFilter,
  type AttributedOrdersView,
  type AttributedOrderTotals,
  type AttributedOrderView,
  type AttributedPaymentStatus,
  type IAttributedOrderService,
} from './features/attributed-orders/index';
export {
  canReadPartnerReports,
  MIN_DISTINCT_ORDERS_PER_SALES_ROW,
  PARTNER_REPORT_ROLES,
  REPORTED_PAYMENT_STATUSES,
  type IPartnerReportService,
  type MonthlySalesView,
  type OtherItemsView,
  type PartnerReportError,
  type PartnerReportOptions,
  type PartnerReportView,
  type PartnerSalesRowView,
  type ReportLocale,
  type SalesRowView,
  type StaffPartnerReportError,
  type StaffPartnerReportView,
} from './features/partner-report/index';
export { sumSalesFigures } from './helpers/money/index';
