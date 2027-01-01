import { GOVERNORATES } from '@findeg/domain';
import {
  countPublishedListsByPartnerIds,
  getPartnerSchoolFilterOptions,
  getPartnerSchoolProfile,
  getPublishedSupplyListsByPartnerIds,
  listPartnerSchoolProfiles,
} from '../school-list-queries';
import type {
  ISchoolDirectory,
  SchoolFilterOptions,
  SchoolListPartnersPort,
  SchoolProfile,
  SchoolProfileList,
  SchoolSearchParams,
  SchoolSearchResult,
  SchoolSupplyListDatabase,
} from '../../types';

/** Reads Partner Schools and their profiles; published lists are the only lists it exposes. */
export class SchoolDirectory implements ISchoolDirectory {
  constructor(
    private readonly getDb: () => Promise<SchoolSupplyListDatabase>,
    private readonly partnersPort: SchoolListPartnersPort,
  ) {}

  async searchSchools({
    page,
    pageSize,
    query,
    withPublishedLists,
    governorate,
    schoolType,
    academicSystem,
  }: SchoolSearchParams): Promise<{ items: SchoolSearchResult[]; totalCount: number }> {
    const db = await this.getDb();
    const profiles = await listPartnerSchoolProfiles(db, {
      governorate,
      schoolType,
      academicSystem,
    });
    if (profiles.length === 0) return { items: [], totalCount: 0 };

    const partnerIds = profiles.map((profile) => profile.businessPartnerId);
    const [partners, counts] = await Promise.all([
      this.partnersPort.getByIds(db, partnerIds),
      countPublishedListsByPartnerIds(db, partnerIds),
    ]);
    const partnerById = new Map(partners.map((partner) => [partner.id, partner]));
    const normalizedQuery = query?.trim().toLowerCase();

    const matched = profiles
      .flatMap((profile) => {
        const partner = partnerById.get(profile.businessPartnerId);
        if (!partner) return [];
        if (
          normalizedQuery &&
          !partner.nameEn.toLowerCase().includes(normalizedQuery) &&
          !partner.nameAr.toLowerCase().includes(normalizedQuery)
        ) {
          return [];
        }
        const publishedListCount = counts.get(profile.businessPartnerId) ?? 0;
        if (withPublishedLists && publishedListCount === 0) return [];
        return [
          {
            id: partner.id,
            code: partner.code,
            nameEn: partner.nameEn,
            nameAr: partner.nameAr,
            governorate: profile.governorate,
            area: profile.area,
            schoolType: profile.schoolType,
            academicSystem: profile.academicSystem,
            logoUrl: profile.logoUrl,
            publishedListCount,
          },
        ];
      })
      .sort((a, b) => a.nameEn.localeCompare(b.nameEn) || a.id - b.id);

    const offset = (Math.max(page, 1) - 1) * pageSize;
    const items: SchoolSearchResult[] = matched.slice(offset, offset + pageSize).map((entry) => ({
      code: entry.code,
      nameEn: entry.nameEn,
      nameAr: entry.nameAr,
      governorate: entry.governorate,
      area: entry.area,
      schoolType: entry.schoolType,
      academicSystem: entry.academicSystem,
      logoUrl: entry.logoUrl,
      publishedListCount: entry.publishedListCount,
    }));
    return { items, totalCount: matched.length };
  }

  async getByCode(code: string): Promise<SchoolProfile | null> {
    const db = await this.getDb();
    const partner = await this.partnersPort.getByCode(db, code);
    if (!partner) return null;
    const profile = await getPartnerSchoolProfile(db, partner.id);
    if (!profile) return null;

    const listRows = await getPublishedSupplyListsByPartnerIds([partner.id], db);
    const lists: SchoolProfileList[] = listRows.flatMap((row) =>
      row.publicCode === null
        ? []
        : [
            {
              grade: row.grade,
              academicYear: row.academicYear,
              localizedTitle: row.localizedTitle,
              localizedDescription: row.localizedDescription,
              heroImageUrl: row.heroImageUrl,
              publicCode: row.publicCode,
            },
          ],
    );

    return {
      code: partner.code,
      nameEn: partner.nameEn,
      nameAr: partner.nameAr,
      governorate: profile.governorate,
      area: profile.area,
      schoolType: profile.schoolType,
      academicSystem: profile.academicSystem,
      logoUrl: profile.logoUrl,
      lists,
    };
  }

  async getFilterOptions(): Promise<SchoolFilterOptions> {
    const options = await getPartnerSchoolFilterOptions(await this.getDb());
    return {
      ...options,
      governorates: [...new Set([...GOVERNORATES, ...options.governorates])].sort(),
    };
  }
}
