import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { partnerSchoolProfiles, schoolSupplyLists } from '@findeg/db/schema/school-lists';
import type { SchoolSupplyListReadExecutor } from '../../../../helpers/database';
import type { PartnerSchoolProfileRow } from '../school-profiles';

export interface PartnerSchoolFilterOptionsRow {
  governorates: string[];
  schoolTypes: string[];
  academicSystems: string[];
}

export interface PartnerSchoolDirectoryFilters {
  governorate?: string;
  schoolType?: string;
  academicSystem?: string;
}

/** Lists school profile rows matching optional school metadata filters. */
export async function listPartnerSchoolProfiles(
  executor: SchoolSupplyListReadExecutor,
  filters: PartnerSchoolDirectoryFilters = {},
): Promise<PartnerSchoolProfileRow[]> {
  const conditions = [];
  if (filters.governorate) {
    conditions.push(eq(partnerSchoolProfiles.governorate, filters.governorate));
  }
  if (filters.schoolType) {
    conditions.push(eq(partnerSchoolProfiles.schoolType, filters.schoolType));
  }
  if (filters.academicSystem) {
    conditions.push(eq(partnerSchoolProfiles.academicSystem, filters.academicSystem));
  }
  return executor
    .select()
    .from(partnerSchoolProfiles)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(partnerSchoolProfiles.businessPartnerId));
}

/** Counts published school supply lists per business partner ID using typed `groupBy`. */
export async function countPublishedListsByPartnerIds(
  executor: SchoolSupplyListReadExecutor,
  partnerIds: number[],
): Promise<Map<number, number>> {
  if (partnerIds.length === 0) return new Map();
  const rows = await executor
    .select({
      businessPartnerId: schoolSupplyLists.businessPartnerId,
      publishedListCount: sql<number>`count(*)::int`,
    })
    .from(schoolSupplyLists)
    .where(
      and(
        inArray(schoolSupplyLists.businessPartnerId, partnerIds),
        eq(schoolSupplyLists.status, 'published'),
      ),
    )
    .groupBy(schoolSupplyLists.businessPartnerId);
  return new Map(rows.map((row) => [row.businessPartnerId, row.publishedListCount]));
}

/** Distinct sorted filter values across `school_lists.partner_school_profiles`. */
export async function getPartnerSchoolFilterOptions(
  executor: SchoolSupplyListReadExecutor,
): Promise<PartnerSchoolFilterOptionsRow> {
  const distinct = async (column: AnyPgColumn) => {
    const rows = await executor
      .selectDistinct({ value: column })
      .from(partnerSchoolProfiles)
      .where(isNotNull(column))
      .orderBy(asc(column));
    return rows.flatMap((row) => (typeof row.value === 'string' ? [row.value] : []));
  };
  const [governorates, schoolTypes, academicSystems] = await Promise.all([
    distinct(partnerSchoolProfiles.governorate),
    distinct(partnerSchoolProfiles.schoolType),
    distinct(partnerSchoolProfiles.academicSystem),
  ]);
  return { governorates, schoolTypes, academicSystems };
}
