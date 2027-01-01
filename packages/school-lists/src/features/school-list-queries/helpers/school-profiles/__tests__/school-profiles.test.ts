import { describe, expect, it, vi } from 'vitest';
import { getPartnerSchoolProfile, upsertPartnerSchoolProfile } from '../index';
import type {
  SchoolSupplyListReadExecutor,
  SchoolSupplyListTransaction,
} from '../../../../../helpers/database';

describe('school-profiles queries', () => {
  it('reads and upserts partner school profiles', async () => {
    const profile = {
      businessPartnerId: 2,
      governorate: 'Cairo',
      area: 'Maadi',
      schoolType: 'Private',
      academicSystem: 'National',
      logoUrl: null,
    };
    const executor = {
      select: vi.fn().mockReturnValue({
        from: () => ({ where: () => Promise.resolve([profile]) }),
      }),
    } as unknown as SchoolSupplyListReadExecutor;
    expect(await getPartnerSchoolProfile(executor, 2)).toEqual(profile);

    const returning = vi.fn().mockResolvedValueOnce([profile]).mockResolvedValueOnce([]);
    const tx = {
      insert: vi.fn().mockReturnValue({
        values: () => ({ onConflictDoUpdate: () => ({ returning }) }),
      }),
    } as unknown as SchoolSupplyListTransaction;
    expect(await upsertPartnerSchoolProfile(tx, profile)).toEqual(profile);
    await expect(upsertPartnerSchoolProfile(tx, profile)).rejects.toThrow('Failed to upsert');
  });
});
