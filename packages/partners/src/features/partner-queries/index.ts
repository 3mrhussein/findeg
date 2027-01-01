import { PARTNER_ADMINISTRATOR, type PartnerRole } from '@findeg/domain';
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { PgTransactionConfig } from 'drizzle-orm/pg-core';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from '@findeg/db/schema/partners';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

/**
 * Structural transaction surface derived from the scoped `partners` schema.
 * Remains assignable from full-schema, scoped-schema, and schemaless Drizzle handles.
 */
export type PartnerTransaction = Pick<
  SchemaTransaction,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete' | 'rollback'
>;

/**
 * Structural database surface derived from the scoped `partners` schema.
 */
export type PartnerDatabase = Pick<
  SchemaDatabase,
  'select' | 'selectDistinct' | 'selectDistinctOn' | 'insert' | 'update' | 'delete'
> & {
  transaction<T>(
    fn: (tx: PartnerTransaction) => Promise<T>,
    config?: PgTransactionConfig,
  ): Promise<T>;
};

export type PartnerExecutor = PartnerDatabase | PartnerTransaction;

/** Narrow read-only executor accepted by public cross-context partner lookup queries. */
export type PartnerReadExecutor = Pick<PartnerTransaction, 'select'>;

/** Narrow transaction executor required by `SELECT ... FOR UPDATE` partner locks. */
export type PartnerLockExecutor = Pick<PartnerTransaction, 'select' | 'rollback'>;

const {
  businessPartners,
  partnerAccessHistory,
  partnerInvitations,
  partnerInvitationTokens,
  partnerMemberships,
} = schema;

/** An active membership holding `partner-administrator`; the one definition in this layer. */
const isActiveAdministratorRow = and(
  eq(partnerMemberships.status, 'active'),
  sql`${PARTNER_ADMINISTRATOR} = any(${partnerMemberships.roles})`,
);

export type BusinessPartnerRow = typeof businessPartners.$inferSelect;
export type NewBusinessPartnerRow = Pick<
  typeof businessPartners.$inferInsert,
  'code' | 'nameEn' | 'nameAr'
>;
export type BusinessPartnerPatch = Partial<Pick<BusinessPartnerRow, 'code' | 'nameEn' | 'nameAr'>>;
export type NewPartnerAccessHistoryRow = typeof partnerAccessHistory.$inferInsert;

const BUSINESS_PARTNER_CODE_CONSTRAINT = 'business_partners_code_unique';

function requireRow<T>(rows: T[], message: string): T {
  const row = rows.at(0);
  if (!row) {
    throw new Error(message);
  }
  return row;
}

/** True when `error` is the unique-violation on `business_partners.code`. */
export function isPartnerCodeTakenError(error: unknown): boolean {
  let current = error;
  while (current && typeof current === 'object') {
    const record = current as Record<string, unknown>;
    if (
      record['code'] === '23505' &&
      record['constraint_name'] === BUSINESS_PARTNER_CODE_CONSTRAINT
    ) {
      return true;
    }
    current = record['cause'];
  }
  return false;
}

export async function listBusinessPartners(
  executor: PartnerExecutor,
): Promise<BusinessPartnerRow[]> {
  return executor.select().from(businessPartners).orderBy(asc(businessPartners.code));
}

export async function getBusinessPartnerById(
  executor: PartnerReadExecutor,
  id: number,
): Promise<BusinessPartnerRow | undefined> {
  const rows = await executor.select().from(businessPartners).where(eq(businessPartners.id, id));
  return rows.at(0);
}

/** Batch-loads Business Partners by ID without cross-schema JOINs. */
export async function getBusinessPartnersByIds(
  executor: PartnerReadExecutor,
  ids: readonly number[],
): Promise<BusinessPartnerRow[]> {
  if (ids.length === 0) return [];
  return executor
    .select()
    .from(businessPartners)
    .where(inArray(businessPartners.id, [...ids]))
    .orderBy(asc(businessPartners.code));
}

export async function getBusinessPartnerByCode(
  executor: PartnerReadExecutor,
  code: string,
): Promise<BusinessPartnerRow | undefined> {
  const rows = await executor
    .select()
    .from(businessPartners)
    .where(eq(businessPartners.code, code));
  return rows.at(0);
}

/**
 * Lists active Business Partners (optionally restricted to `partnerIds` supplied from
 * `school_lists.partner_school_profiles` by callers outside this schema).
 */
export async function listActiveSchoolPartners(
  executor: PartnerReadExecutor,
  partnerIds?: readonly number[],
): Promise<BusinessPartnerRow[]> {
  if (partnerIds !== undefined && partnerIds.length === 0) return [];
  const condition =
    partnerIds !== undefined
      ? and(eq(businessPartners.status, 'active'), inArray(businessPartners.id, [...partnerIds]))
      : eq(businessPartners.status, 'active');
  return executor
    .select()
    .from(businessPartners)
    .where(condition)
    .orderBy(asc(businessPartners.code));
}

/** Locks the row (`SELECT … FOR UPDATE`) so changes to one partner run one at a time. */
export async function lockBusinessPartnerForUpdate(
  executor: PartnerLockExecutor,
  id: number,
): Promise<BusinessPartnerRow | undefined> {
  const rows = await executor
    .select()
    .from(businessPartners)
    .where(eq(businessPartners.id, id))
    .for('update');
  return rows.at(0);
}

/** Alias retained for existing internal Partner service imports. */
export const lockBusinessPartnerById = lockBusinessPartnerForUpdate;

export async function insertBusinessPartner(
  executor: PartnerTransaction,
  values: NewBusinessPartnerRow,
): Promise<BusinessPartnerRow> {
  const rows = await executor.insert(businessPartners).values(values).returning();
  return requireRow(rows, 'Failed to insert business partner');
}

export async function updateBusinessPartner(
  executor: PartnerTransaction,
  id: number,
  patch: BusinessPartnerPatch,
): Promise<BusinessPartnerRow> {
  const rows = await executor
    .update(businessPartners)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(businessPartners.id, id))
    .returning();
  return requireRow(rows, `Failed to update business partner ${String(id)}`);
}

export async function setBusinessPartnerStatus(
  executor: PartnerTransaction,
  id: number,
  status: BusinessPartnerRow['status'],
): Promise<BusinessPartnerRow> {
  const rows = await executor
    .update(businessPartners)
    .set({ status, updatedAt: new Date() })
    .where(eq(businessPartners.id, id))
    .returning();
  return requireRow(rows, `Failed to set status for business partner ${String(id)}`);
}

/** True when the partner has an active membership holding `partner-administrator`. */
export async function hasActivePartnerAdministrator(
  executor: PartnerExecutor,
  businessPartnerId: number,
): Promise<boolean> {
  const rows = await executor
    .select({ id: partnerMemberships.id })
    .from(partnerMemberships)
    .where(
      and(eq(partnerMemberships.businessPartnerId, businessPartnerId), isActiveAdministratorRow),
    )
    .limit(1);
  return rows.at(0) !== undefined;
}

export async function insertPartnerAccessHistory(
  executor: PartnerTransaction,
  row: NewPartnerAccessHistoryRow,
): Promise<void> {
  await executor.insert(partnerAccessHistory).values(row);
}

export type PartnerInvitationRow = typeof partnerInvitations.$inferSelect;
export type NewPartnerInvitationRow = Pick<
  typeof partnerInvitations.$inferInsert,
  'businessPartnerId' | 'email' | 'roles' | 'invitedByUserId' | 'expiresAt'
>;

export async function getPartnerInvitationById(
  executor: PartnerExecutor,
  id: number,
): Promise<PartnerInvitationRow | undefined> {
  const rows = await executor
    .select()
    .from(partnerInvitations)
    .where(eq(partnerInvitations.id, id));
  return rows.at(0);
}

export async function listPendingPartnerInvitations(
  executor: PartnerExecutor,
  businessPartnerId: number,
): Promise<PartnerInvitationRow[]> {
  return executor
    .select()
    .from(partnerInvitations)
    .where(
      and(
        eq(partnerInvitations.businessPartnerId, businessPartnerId),
        eq(partnerInvitations.status, 'pending'),
      ),
    )
    .orderBy(asc(partnerInvitations.createdAt), asc(partnerInvitations.id));
}

export async function getPendingPartnerInvitationByEmail(
  executor: PartnerTransaction,
  businessPartnerId: number,
  email: string,
): Promise<PartnerInvitationRow | undefined> {
  const rows = await executor
    .select()
    .from(partnerInvitations)
    .where(
      and(
        eq(partnerInvitations.businessPartnerId, businessPartnerId),
        eq(partnerInvitations.email, email),
        eq(partnerInvitations.status, 'pending'),
      ),
    );
  return rows.at(0);
}

export async function insertPartnerInvitation(
  executor: PartnerTransaction,
  values: NewPartnerInvitationRow,
): Promise<PartnerInvitationRow> {
  const rows = await executor.insert(partnerInvitations).values(values).returning();
  return requireRow(rows, 'Failed to insert partner invitation');
}

export async function setPartnerInvitationStatus(
  executor: PartnerTransaction,
  id: number,
  status: PartnerInvitationRow['status'],
): Promise<PartnerInvitationRow> {
  const rows = await executor
    .update(partnerInvitations)
    .set({ status })
    .where(eq(partnerInvitations.id, id))
    .returning();
  return requireRow(rows, `Failed to set status for partner invitation ${String(id)}`);
}

export async function setPartnerInvitationExpiry(
  executor: PartnerTransaction,
  id: number,
  expiresAt: Date,
): Promise<PartnerInvitationRow> {
  const rows = await executor
    .update(partnerInvitations)
    .set({ expiresAt })
    .where(eq(partnerInvitations.id, id))
    .returning();
  return requireRow(rows, `Failed to set expiry for partner invitation ${String(id)}`);
}

export async function insertPartnerInvitationToken(
  executor: PartnerTransaction,
  invitationId: number,
  tokenDigest: string,
): Promise<void> {
  await executor.insert(partnerInvitationTokens).values({ invitationId, tokenDigest });
}

/** The invitation a token digest belongs to, whatever its state. */
export async function getPartnerInvitationByTokenDigest(
  executor: PartnerExecutor,
  tokenDigest: string,
): Promise<PartnerInvitationRow | undefined> {
  const rows = await executor
    .select({ invitation: partnerInvitations })
    .from(partnerInvitationTokens)
    .innerJoin(partnerInvitations, eq(partnerInvitations.id, partnerInvitationTokens.invitationId))
    .where(eq(partnerInvitationTokens.tokenDigest, tokenDigest));
  return rows.at(0)?.invitation;
}

export type PartnerMembershipRow = typeof partnerMemberships.$inferSelect;
export type NewPartnerMembershipRow = Pick<
  typeof partnerMemberships.$inferInsert,
  'businessPartnerId' | 'userId' | 'invitationId' | 'roles'
>;

const isCurrentMembership = ne(partnerMemberships.status, 'ended');

export async function getCurrentPartnerMembership(
  executor: PartnerExecutor,
  businessPartnerId: number,
  userId: number,
): Promise<PartnerMembershipRow | undefined> {
  const rows = await executor
    .select()
    .from(partnerMemberships)
    .where(
      and(
        eq(partnerMemberships.businessPartnerId, businessPartnerId),
        eq(partnerMemberships.userId, userId),
        isCurrentMembership,
      ),
    );
  return rows.at(0);
}

export async function insertPartnerMembership(
  executor: PartnerTransaction,
  values: NewPartnerMembershipRow,
): Promise<PartnerMembershipRow> {
  const rows = await executor.insert(partnerMemberships).values(values).returning();
  return requireRow(rows, 'Failed to insert partner membership');
}

export type ActivePartnerMembershipRow = {
  membership: PartnerMembershipRow;
  partner: BusinessPartnerRow;
};

/** A user's active memberships with their Business Partners, ordered by partner code. */
export async function listActivePartnerMembershipsForUser(
  executor: PartnerExecutor,
  userId: number,
): Promise<ActivePartnerMembershipRow[]> {
  return executor
    .select({ membership: partnerMemberships, partner: businessPartners })
    .from(partnerMemberships)
    .innerJoin(businessPartners, eq(businessPartners.id, partnerMemberships.businessPartnerId))
    .where(and(eq(partnerMemberships.userId, userId), eq(partnerMemberships.status, 'active')))
    .orderBy(asc(businessPartners.code));
}

/** A non-ended membership of the partner held by any of the supplied user IDs. */
export async function getCurrentPartnerMembershipForUserIds(
  executor: PartnerExecutor,
  businessPartnerId: number,
  userIds: number[],
): Promise<PartnerMembershipRow | undefined> {
  if (userIds.length === 0) return undefined;
  const rows = await executor
    .select()
    .from(partnerMemberships)
    .where(
      and(
        eq(partnerMemberships.businessPartnerId, businessPartnerId),
        isCurrentMembership,
        inArray(partnerMemberships.userId, userIds),
      ),
    );
  return rows.at(0);
}

export async function getPartnerMembershipById(
  executor: PartnerExecutor,
  id: number,
): Promise<PartnerMembershipRow | undefined> {
  const rows = await executor
    .select()
    .from(partnerMemberships)
    .where(eq(partnerMemberships.id, id));
  return rows.at(0);
}

/** Non-ended memberships of the partner, oldest first. Caller hydrates user fields via Identity. */
export async function listCurrentPartnerMembers(
  executor: PartnerExecutor,
  businessPartnerId: number,
): Promise<PartnerMembershipRow[]> {
  return executor
    .select()
    .from(partnerMemberships)
    .where(and(eq(partnerMemberships.businessPartnerId, businessPartnerId), isCurrentMembership))
    .orderBy(asc(partnerMemberships.createdAt), asc(partnerMemberships.id));
}

/** Count of active `partner-administrator` memberships other than `excludingMembershipId`. */
export async function countOtherActivePartnerAdministrators(
  executor: PartnerTransaction,
  businessPartnerId: number,
  excludingMembershipId: number,
): Promise<number> {
  const rows = await executor
    .select({ id: partnerMemberships.id })
    .from(partnerMemberships)
    .where(
      and(
        eq(partnerMemberships.businessPartnerId, businessPartnerId),
        ne(partnerMemberships.id, excludingMembershipId),
        isActiveAdministratorRow,
      ),
    );
  return rows.length;
}

export type PartnerMembershipPatch = Partial<Pick<PartnerMembershipRow, 'roles' | 'status'>>;

/** Applies the patch and bumps `authorization_version` (the stale-edit guard). */
export async function updatePartnerMembership(
  executor: PartnerTransaction,
  id: number,
  patch: PartnerMembershipPatch,
  updatedAt: Date,
): Promise<PartnerMembershipRow> {
  const rows = await executor
    .update(partnerMemberships)
    .set({
      ...patch,
      authorizationVersion: sql`${partnerMemberships.authorizationVersion} + 1`,
      updatedAt,
    })
    .where(eq(partnerMemberships.id, id))
    .returning();
  return requireRow(rows, `Failed to update partner membership ${String(id)}`);
}

/** Roles of the user's active membership in a Business Partner, or null with none (ADR-0010). */
export async function getActiveMembershipRoles(
  executor: PartnerExecutor,
  businessPartnerId: number,
  userId: number,
): Promise<PartnerRole[] | null> {
  const rows = await executor
    .select({ roles: partnerMemberships.roles })
    .from(partnerMemberships)
    .where(
      and(
        eq(partnerMemberships.businessPartnerId, businessPartnerId),
        eq(partnerMemberships.userId, userId),
        eq(partnerMemberships.status, 'active'),
      ),
    );
  return rows.at(0)?.roles ?? null;
}
