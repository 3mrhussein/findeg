import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolDirectory } from '../index';
import type { SchoolListPartnersPort } from '../../../types';

const queryMocks = vi.hoisted(() => ({
  listPartnerSchoolProfiles: vi.fn(),
  countPublishedListsByPartnerIds: vi.fn(),
  getPartnerSchoolFilterOptions: vi.fn(),
  getPartnerSchoolProfile: vi.fn(),
  getPublishedSupplyListsByPartnerIds: vi.fn(),
}));

vi.mock('../../school-list-queries', () => queryMocks);

const partnerMocks = {
  getByIds: vi.fn<SchoolListPartnersPort['getByIds']>(),
  getByCode: vi.fn<SchoolListPartnersPort['getByCode']>(),
  lockForUpdate: vi.fn<SchoolListPartnersPort['lockForUpdate']>(),
};
const partnersPort: SchoolListPartnersPort = partnerMocks;

const directory = () => new SchoolDirectory(() => Promise.resolve({} as never), partnersPort);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('SchoolDirectory', () => {
  it('filters by name/published lists, sorts by English name, and paginates', async () => {
    queryMocks.listPartnerSchoolProfiles.mockResolvedValue([
      {
        businessPartnerId: 1,
        governorate: 'Cairo',
        area: 'Maadi',
        schoolType: 'Private',
        academicSystem: 'National',
        logoUrl: null,
      },
      {
        businessPartnerId: 2,
        governorate: 'Cairo',
        area: 'Zamalek',
        schoolType: 'Private',
        academicSystem: 'National',
        logoUrl: '/z.png',
      },
      {
        businessPartnerId: 3,
        governorate: 'Cairo',
        area: 'Heliopolis',
        schoolType: 'Private',
        academicSystem: 'National',
        logoUrl: null,
      },
    ]);
    partnerMocks.getByIds.mockResolvedValue([
      { id: 1, code: 'SCH-B', nameEn: 'Beta School', nameAr: 'بيتا', status: 'active' },
      { id: 2, code: 'SCH-A', nameEn: 'Alpha School', nameAr: 'ألفا', status: 'active' },
      { id: 3, code: 'SCH-C', nameEn: 'Gamma Academy', nameAr: 'جاما', status: 'active' },
    ]);
    queryMocks.countPublishedListsByPartnerIds.mockResolvedValue(
      new Map([
        [1, 2],
        [2, 0],
        [3, 1],
      ]),
    );

    const all = await directory().searchSchools({ query: 'school', page: 0, pageSize: 1 });
    expect(all.totalCount).toBe(2);
    expect(all.items.map((s) => s.code)).toEqual(['SCH-A']);

    const publishedOnly = await directory().searchSchools({
      query: 'school',
      withPublishedLists: true,
      page: 1,
      pageSize: 10,
    });
    expect(publishedOnly.totalCount).toBe(1);
    expect(publishedOnly.items.map((s) => [s.code, s.publishedListCount])).toEqual([['SCH-B', 2]]);
  });

  it('returns empty results when no profiles match', async () => {
    queryMocks.listPartnerSchoolProfiles.mockResolvedValue([]);
    expect(await directory().searchSchools({ page: 1, pageSize: 10 })).toEqual({
      items: [],
      totalCount: 0,
    });
    expect(partnerMocks.getByIds).not.toHaveBeenCalled();
  });

  it('returns a school profile by its Business Partner code with published lists only', async () => {
    partnerMocks.getByCode.mockResolvedValue({
      id: 9,
      code: 'SCH-1',
      nameEn: 'Nile School',
      nameAr: 'مدرسة النيل',
      status: 'active',
    });
    queryMocks.getPartnerSchoolProfile.mockResolvedValue({
      businessPartnerId: 9,
      governorate: 'Cairo',
      area: 'Maadi',
      schoolType: 'Private',
      academicSystem: 'National',
      logoUrl: null,
    });
    queryMocks.getPublishedSupplyListsByPartnerIds.mockResolvedValue([
      {
        grade: 'Grade 1',
        academicYear: '2026-2027',
        localizedTitle: { en: 'G1' },
        localizedDescription: null,
        heroImageUrl: null,
        publicCode: 'CODE-1',
      },
      {
        grade: 'Grade 2',
        academicYear: '2026-2027',
        localizedTitle: { en: 'G2' },
        localizedDescription: null,
        heroImageUrl: null,
        publicCode: null,
      },
    ]);

    const profile = await directory().getByCode('SCH-1');
    expect(profile).toMatchObject({
      code: 'SCH-1',
      nameEn: 'Nile School',
      lists: [expect.objectContaining({ publicCode: 'CODE-1' })],
    });
  });

  it('returns null when partner or school profile does not exist', async () => {
    partnerMocks.getByCode.mockResolvedValueOnce(undefined);
    expect(await directory().getByCode('MISSING')).toBeNull();

    partnerMocks.getByCode.mockResolvedValueOnce({
      id: 1,
      code: 'NO-PROFILE',
      nameEn: 'Corp',
      nameAr: 'شركة',
      status: 'active',
    });
    queryMocks.getPartnerSchoolProfile.mockResolvedValueOnce(undefined);
    expect(await directory().getByCode('NO-PROFILE')).toBeNull();
  });

  it('merges and sorts governorate options with the Domain list', async () => {
    queryMocks.getPartnerSchoolFilterOptions.mockResolvedValue({
      governorates: ['Zz-Extra'],
      schoolTypes: ['Private'],
      academicSystems: ['IGCSE'],
    });
    const options = await directory().getFilterOptions();
    expect(options.governorates).toEqual([...options.governorates].sort());
    expect(options.governorates).toContain('Zz-Extra');
    expect(new Set(options.governorates).size).toBe(options.governorates.length);
    expect(options.schoolTypes).toEqual(['Private']);
  });
});
