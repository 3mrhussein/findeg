import { describe, expect, it, vi } from 'vitest';
import {
  countPublishedListsByPartnerIds,
  getPartnerSchoolFilterOptions,
  listPartnerSchoolProfiles,
} from '../index';
import type { SchoolSupplyListReadExecutor } from '../../../../../helpers/database';

function makeSelectExecutor(result: unknown) {
  const orderBy = vi.fn().mockResolvedValue(result);
  const groupBy = vi.fn().mockResolvedValue(result);
  const where = vi
    .fn()
    .mockReturnValue(Object.assign(Promise.resolve(result), { orderBy, groupBy }));
  const from = vi.fn().mockReturnValue({ where });
  const select = vi.fn().mockReturnValue({ from });
  const selectDistinct = vi.fn().mockReturnValue({ from });
  return { select, selectDistinct };
}

describe('directory-queries', () => {
  it('short-circuits empty partner IDs and aggregates published counts', async () => {
    const empty = makeSelectExecutor([]);
    expect(
      await countPublishedListsByPartnerIds(empty as unknown as SchoolSupplyListReadExecutor, []),
    ).toEqual(new Map());
    expect(empty.select).not.toHaveBeenCalled();

    const populated = makeSelectExecutor([{ businessPartnerId: 2, publishedListCount: 3 }]);
    expect(
      await countPublishedListsByPartnerIds(
        populated as unknown as SchoolSupplyListReadExecutor,
        [2],
      ),
    ).toEqual(new Map([[2, 3]]));
  });

  it('lists school profiles with optional filters and collects distinct filter options', async () => {
    const profile = {
      businessPartnerId: 2,
      governorate: 'Cairo',
      area: 'Maadi',
      schoolType: 'Private',
      academicSystem: 'National',
      logoUrl: null,
    };
    const exec = makeSelectExecutor([profile]);
    expect(
      await listPartnerSchoolProfiles(exec as unknown as SchoolSupplyListReadExecutor),
    ).toEqual([profile]);
    expect(
      await listPartnerSchoolProfiles(exec as unknown as SchoolSupplyListReadExecutor, {
        governorate: 'Cairo',
        schoolType: 'Private',
        academicSystem: 'National',
      }),
    ).toEqual([profile]);

    const filterExec = makeSelectExecutor([{ value: 'Cairo' }, { value: null }]);
    expect(
      await getPartnerSchoolFilterOptions(filterExec as unknown as SchoolSupplyListReadExecutor),
    ).toEqual({
      governorates: ['Cairo'],
      schoolTypes: ['Cairo'],
      academicSystems: ['Cairo'],
    });
  });
});
