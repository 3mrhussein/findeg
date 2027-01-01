import { describe, expect, it, vi } from 'vitest';
import {
  countOtherActivePartnerAdministrators,
  getActiveMembershipRoles,
  getBusinessPartnerByCode,
  getBusinessPartnerById,
  getBusinessPartnersByIds,
  getCurrentPartnerMembership,
  getCurrentPartnerMembershipForUserIds,
  getPartnerInvitationById,
  getPartnerInvitationByTokenDigest,
  getPartnerMembershipById,
  getPendingPartnerInvitationByEmail,
  hasActivePartnerAdministrator,
  insertBusinessPartner,
  insertPartnerAccessHistory,
  insertPartnerInvitation,
  insertPartnerInvitationToken,
  insertPartnerMembership,
  isPartnerCodeTakenError,
  listActivePartnerMembershipsForUser,
  listActiveSchoolPartners,
  listBusinessPartners,
  listCurrentPartnerMembers,
  listPendingPartnerInvitations,
  lockBusinessPartnerForUpdate,
  setBusinessPartnerStatus,
  setPartnerInvitationExpiry,
  setPartnerInvitationStatus,
  updateBusinessPartner,
  updatePartnerMembership,
  type PartnerExecutor,
  type PartnerTransaction,
} from '../index';

function selectExecutor(result: unknown) {
  const chain = {
    orderBy: vi.fn().mockResolvedValue(result),
    limit: vi.fn().mockResolvedValue(result),
    for: vi.fn().mockResolvedValue(result),
    then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(onFulfilled, onRejected),
  };
  const where = vi.fn().mockReturnValue(chain);
  const innerJoin = vi.fn().mockReturnValue({ where });
  const from = vi.fn().mockReturnValue({ where, innerJoin, orderBy: chain.orderBy });
  const select = vi.fn().mockReturnValue({ from });
  return {
    select,
    from,
    where,
    innerJoin,
    orderBy: chain.orderBy,
    limit: chain.limit,
    for: chain.for,
  };
}

function writeTransaction(returningValues: unknown[][]) {
  const returning = vi.fn();
  for (const val of returningValues) returning.mockResolvedValueOnce(val);
  const where = vi.fn().mockReturnValue({ returning });
  const set = vi.fn().mockReturnValue({ where });
  const update = vi.fn().mockReturnValue({ set });
  const values = vi.fn().mockReturnValue(Object.assign(Promise.resolve(undefined), { returning }));
  const insert = vi.fn().mockReturnValue({ values });
  return { insert, update, values, set, where, returning, rollback: vi.fn() };
}

describe('partner-queries', () => {
  it('detects business_partners_code_unique violations along error cause chains', () => {
    expect(isPartnerCodeTakenError(null)).toBe(false);
    expect(isPartnerCodeTakenError({ code: '22000' })).toBe(false);
    expect(
      isPartnerCodeTakenError({
        cause: { code: '23505', constraint_name: 'business_partners_code_unique' },
      }),
    ).toBe(true);
  });

  it('reads partners by list, id, batch ids, code, active school filter, and FOR UPDATE lock', async () => {
    const partner = { id: 1, code: 'sch-1', status: 'active' };
    const exec = selectExecutor([partner]);
    await expect(listBusinessPartners(exec as unknown as PartnerExecutor)).resolves.toEqual([
      partner,
    ]);
    await expect(getBusinessPartnerById(exec as unknown as PartnerExecutor, 1)).resolves.toEqual(
      partner,
    );
    await expect(
      getBusinessPartnersByIds(exec as unknown as PartnerExecutor, [1, 2]),
    ).resolves.toEqual([partner]);
    await expect(
      getBusinessPartnerByCode(exec as unknown as PartnerExecutor, 'sch-1'),
    ).resolves.toEqual(partner);
    await expect(listActiveSchoolPartners(exec as unknown as PartnerExecutor)).resolves.toEqual([
      partner,
    ]);
    await expect(
      listActiveSchoolPartners(exec as unknown as PartnerExecutor, [1]),
    ).resolves.toEqual([partner]);
    await expect(
      lockBusinessPartnerForUpdate(exec as unknown as PartnerTransaction, 1),
    ).resolves.toEqual(partner);

    const empty = selectExecutor([]);
    await expect(
      getBusinessPartnersByIds(empty as unknown as PartnerExecutor, []),
    ).resolves.toEqual([]);
    await expect(
      listActiveSchoolPartners(empty as unknown as PartnerExecutor, []),
    ).resolves.toEqual([]);
    expect(empty.select).not.toHaveBeenCalled();
  });

  it('writes partners and history rows and throws when returning is empty', async () => {
    const partner = { id: 2, code: 'sch-2', status: 'onboarding' };
    const tx = writeTransaction([[partner], [partner], [partner], []]);

    await expect(
      insertBusinessPartner(tx as unknown as PartnerTransaction, {
        code: 'sch-2',
        nameEn: 'A',
        nameAr: 'ب',
      }),
    ).resolves.toEqual(partner);
    await expect(
      updateBusinessPartner(tx as unknown as PartnerTransaction, 2, { nameEn: 'C' }),
    ).resolves.toEqual(partner);
    await expect(
      setBusinessPartnerStatus(tx as unknown as PartnerTransaction, 2, 'active'),
    ).resolves.toEqual(partner);
    await expect(
      insertBusinessPartner(tx as unknown as PartnerTransaction, {
        code: 'x',
        nameEn: 'A',
        nameAr: 'ب',
      }),
    ).rejects.toThrow('Failed to insert business partner');

    await insertPartnerAccessHistory(tx as unknown as PartnerTransaction, {
      businessPartnerId: 2,
      actorUserId: 1,
      actorKind: 'staff',
      action: 'partner.created',
      before: null,
      after: {},
    });
    expect(tx.insert).toHaveBeenCalledTimes(3);
  });

  it('reads and writes invitations and invitation tokens', async () => {
    const inv = { id: 5, businessPartnerId: 1, email: 'a@b.co', status: 'pending' };
    const exec = selectExecutor([inv]);
    await expect(getPartnerInvitationById(exec as unknown as PartnerExecutor, 5)).resolves.toEqual(
      inv,
    );
    await expect(
      listPendingPartnerInvitations(exec as unknown as PartnerExecutor, 1),
    ).resolves.toEqual([inv]);
    await expect(
      getPendingPartnerInvitationByEmail(exec as unknown as PartnerTransaction, 1, 'a@b.co'),
    ).resolves.toEqual(inv);

    const joinExec = selectExecutor([{ invitation: inv }]);
    await expect(
      getPartnerInvitationByTokenDigest(joinExec as unknown as PartnerExecutor, 'digest'),
    ).resolves.toEqual(inv);

    const tx = writeTransaction([[inv], [inv], [inv]]);
    await expect(
      insertPartnerInvitation(tx as unknown as PartnerTransaction, {
        businessPartnerId: 1,
        email: 'a@b.co',
        roles: ['list-manager'],
        invitedByUserId: 9,
        expiresAt: new Date(),
      }),
    ).resolves.toEqual(inv);
    await expect(
      setPartnerInvitationStatus(tx as unknown as PartnerTransaction, 5, 'revoked'),
    ).resolves.toEqual(inv);
    await expect(
      setPartnerInvitationExpiry(tx as unknown as PartnerTransaction, 5, new Date()),
    ).resolves.toEqual(inv);
    await insertPartnerInvitationToken(tx as unknown as PartnerTransaction, 5, 'digest');
    expect(tx.insert).toHaveBeenCalledTimes(2);
  });

  it('reads and writes memberships and active administrator checks', async () => {
    const mem = { id: 8, businessPartnerId: 1, userId: 4, roles: ['partner-administrator'] };
    const exec = selectExecutor([mem]);
    await expect(
      hasActivePartnerAdministrator(exec as unknown as PartnerExecutor, 1),
    ).resolves.toBe(true);
    await expect(
      getCurrentPartnerMembership(exec as unknown as PartnerExecutor, 1, 4),
    ).resolves.toEqual(mem);
    await expect(
      getCurrentPartnerMembershipForUserIds(exec as unknown as PartnerExecutor, 1, [4]),
    ).resolves.toEqual(mem);
    await expect(getPartnerMembershipById(exec as unknown as PartnerExecutor, 8)).resolves.toEqual(
      mem,
    );
    await expect(listCurrentPartnerMembers(exec as unknown as PartnerExecutor, 1)).resolves.toEqual(
      [mem],
    );
    await expect(
      countOtherActivePartnerAdministrators(exec as unknown as PartnerTransaction, 1, 99),
    ).resolves.toBe(1);
    await expect(
      listActivePartnerMembershipsForUser(exec as unknown as PartnerExecutor, 4),
    ).resolves.toEqual([mem]);
    await expect(
      getActiveMembershipRoles(exec as unknown as PartnerExecutor, 1, 4),
    ).resolves.toEqual(['partner-administrator']);

    const empty = selectExecutor([]);
    await expect(
      hasActivePartnerAdministrator(empty as unknown as PartnerExecutor, 1),
    ).resolves.toBe(false);
    await expect(
      getCurrentPartnerMembershipForUserIds(empty as unknown as PartnerExecutor, 1, []),
    ).resolves.toBeUndefined();
    await expect(
      getActiveMembershipRoles(empty as unknown as PartnerExecutor, 1, 4),
    ).resolves.toBeNull();

    const tx = writeTransaction([[mem], [mem]]);
    await expect(
      insertPartnerMembership(tx as unknown as PartnerTransaction, {
        businessPartnerId: 1,
        userId: 4,
        invitationId: 5,
        roles: ['partner-administrator'],
      }),
    ).resolves.toEqual(mem);
    await expect(
      updatePartnerMembership(
        tx as unknown as PartnerTransaction,
        8,
        { status: 'suspended' },
        new Date(),
      ),
    ).resolves.toEqual(mem);
  });
});
