import { eq } from 'drizzle-orm';
import { partnerSchoolProfiles } from '@findeg/db/schema/school-lists';
import type {
  SchoolSupplyListReadExecutor,
  SchoolSupplyListTransaction,
} from '../../../../helpers/database';

export type PartnerSchoolProfileRow = typeof partnerSchoolProfiles.$inferSelect;
export type UpsertPartnerSchoolProfileRow = typeof partnerSchoolProfiles.$inferInsert;

/**
 * Fetches a partner's school-specific profile row, or `undefined` if none exists.
 */
export async function getPartnerSchoolProfile(
  executor: SchoolSupplyListReadExecutor,
  businessPartnerId: number,
): Promise<PartnerSchoolProfileRow | undefined> {
  const rows = await executor
    .select()
    .from(partnerSchoolProfiles)
    .where(eq(partnerSchoolProfiles.businessPartnerId, businessPartnerId));
  return rows.at(0);
}

/**
 * Creates or updates a partner's school profile inside the caller's transaction.
 */
export async function upsertPartnerSchoolProfile(
  tx: SchoolSupplyListTransaction,
  values: UpsertPartnerSchoolProfileRow,
): Promise<PartnerSchoolProfileRow> {
  const rows = await tx
    .insert(partnerSchoolProfiles)
    .values(values)
    .onConflictDoUpdate({
      target: partnerSchoolProfiles.businessPartnerId,
      set: {
        governorate: values.governorate,
        area: values.area,
        schoolType: values.schoolType,
        academicSystem: values.academicSystem,
        logoUrl: values.logoUrl,
      },
    })
    .returning();
  const row = rows.at(0);
  if (!row) {
    throw new Error(
      `Failed to upsert school_lists.partner_school_profiles for partner ${String(values.businessPartnerId)}`,
    );
  }
  return row;
}
