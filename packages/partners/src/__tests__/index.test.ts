import { describe, expect, it, vi } from 'vitest';
import { PERMISSION_CODES } from '@findeg/db/types';
import * as partnerQueries from '../features/partner-queries';
import * as root from '../index';
import { createPartnerMembershipServices } from '../index';

vi.mock('@findeg/db/connection', () => ({
  db: { transaction: (run: (tx: unknown) => unknown) => run({}) },
}));
vi.mock('@findeg/identity', () => ({
  findPartnerUserIdsByEmail: vi.fn(() => Promise.resolve([])),
}));
vi.mock('../features/partner-queries', () => ({
  getBusinessPartnerByCode: vi.fn(),
  getBusinessPartnerById: vi.fn(),
  getBusinessPartnersByIds: vi.fn(),
  listActiveSchoolPartners: vi.fn(),
  lockBusinessPartnerForUpdate: vi.fn(),
  listBusinessPartners: vi.fn(() => Promise.resolve().then(() => [])),
  lockBusinessPartnerById: vi.fn(() =>
    Promise.resolve().then(() => ({
      id: 5,
      code: 'sch-100',
      nameEn: 'Nile',
      nameAr: 'النيل',
      status: 'active',
    })),
  ),
  getCurrentPartnerMembershipForUserIds: vi.fn(() => Promise.resolve().then(() => undefined)),
  getPendingPartnerInvitationByEmail: vi.fn(() => Promise.resolve().then(() => undefined)),
  insertPartnerAccessHistory: vi.fn(() => Promise.resolve().then(() => undefined)),
  insertPartnerInvitation: vi.fn(() =>
    Promise.resolve().then(() => ({
      id: 11,
      businessPartnerId: 5,
      email: 'teacher@example.com',
      roles: ['list-manager'],
      status: 'pending',
      expiresAt: new Date('2026-10-30T00:00:00Z'),
      createdAt: new Date('2026-10-14T00:00:00Z'),
    })),
  ),
  insertPartnerInvitationToken: vi.fn(() => Promise.resolve().then(() => undefined)),
}));

describe('createPartnerMembershipServices', () => {
  it('uses the injected database, the system clock and the no-op delivery by default', async () => {
    const services = createPartnerMembershipServices({
      db: { transaction: (run: (tx: unknown) => unknown) => run({}) } as never,
    });
    const invited = await services.invitations.invite(
      { kind: 'staff', userId: 1, permissionCodes: [PERMISSION_CODES.PARTNERS_MANAGE] },
      5,
      { email: 'teacher@example.com', roles: ['list-manager'] },
    );
    expect(invited.success).toBe(true);
  });

  it('falls back to the shared connection when no database is injected', async () => {
    const services = createPartnerMembershipServices();
    const listed = await services.partners.listPartners({
      kind: 'staff',
      userId: 1,
      permissionCodes: [PERMISSION_CODES.PARTNER_REPORTS_VIEW],
    });
    expect(listed).toEqual({ success: true, data: [] });
    expect(partnerQueries.listBusinessPartners).toHaveBeenCalled();
    expect(typeof root.getBusinessPartnerById).toBe('function');
    expect(typeof root.getBusinessPartnersByIds).toBe('function');
    expect(typeof root.getBusinessPartnerByCode).toBe('function');
    expect(typeof root.listActiveSchoolPartners).toBe('function');
    expect(typeof root.lockBusinessPartnerForUpdate).toBe('function');
    expect(typeof root.createPartnerSalesServices).toBe('function');
  });
});
