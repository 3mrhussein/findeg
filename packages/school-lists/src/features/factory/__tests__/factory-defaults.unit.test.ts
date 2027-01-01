import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSION_CODES } from '@findeg/db/types';
import {
  createAdminSchoolSupplyListService,
  createSchoolDirectory,
  createSchoolSupplyListReader,
  createSchoolSupplyListService,
} from '../index';
import type {
  SchoolListInventoryPort,
  SchoolListPartnersPort,
  SchoolListPricingPort,
} from '../../../types';

const queryMocks = vi.hoisted(() => ({
  getPartnerSchoolProfile: vi.fn(),
  getPartnerSchoolFilterOptions: vi.fn(),
  listPartnerSchoolProfiles: vi.fn(),
  countPublishedListsByPartnerIds: vi.fn(),
  getPublishedSupplyListsByPartnerIds: vi.fn(),
  getSupplyListByPublicCode: vi.fn(),
  listSupplyListsForPartner: vi.fn(),
  listSchoolSupplyListRows: vi.fn(),
}));

const catalogMocks = vi.hoisted(() => ({
  listAttributeValuesForCategory: vi.fn(),
  findVariantCandidatesForCategory: vi.fn(),
}));

const connectionMocks = vi.hoisted(() => ({
  transaction: vi.fn<(run: (tx: unknown) => unknown) => unknown>(),
}));

vi.mock('../../school-list-queries', () => queryMocks);
vi.mock('@findeg/catalog', () => catalogMocks);
vi.mock('@findeg/db/connection', () => ({
  db: { transaction: (run: (tx: unknown) => unknown) => connectionMocks.transaction(run) },
}));

const partnerMocks = {
  getByIds: vi.fn<SchoolListPartnersPort['getByIds']>(),
  getByCode: vi.fn<SchoolListPartnersPort['getByCode']>(),
  lockForUpdate: vi.fn<SchoolListPartnersPort['lockForUpdate']>(),
};
const partnersPort: SchoolListPartnersPort = partnerMocks;
const inventoryPort: SchoolListInventoryPort = {
  getAvailableQuantitiesByVariantIds: vi.fn(),
  getStockFactsByVariantIds: vi.fn(),
};
const pricingPort: SchoolListPricingPort = {
  getListOffer: vi.fn(),
  upsertListOffer: vi.fn(),
  deleteListOffer: vi.fn(),
};

const reader = {
  permissionCodes: [PERMISSION_CODES.ADMIN_SCHOOL_LISTS_READ],
  kind: 'staff' as const,
  userId: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  connectionMocks.transaction.mockImplementation((run: (tx: unknown) => unknown) => run({}));
});

describe('school list factories without an injected database', () => {
  it('opens the shared connection lazily for the directory', async () => {
    partnerMocks.getByCode.mockResolvedValue({
      id: 3,
      code: 'SCH-1',
      nameEn: 'School',
      nameAr: 'مدرسة',
      status: 'active',
    });
    queryMocks.getPartnerSchoolProfile.mockResolvedValue({
      businessPartnerId: 3,
      governorate: 'Cairo',
      area: null,
      schoolType: null,
      academicSystem: null,
      logoUrl: null,
    });
    queryMocks.getPublishedSupplyListsByPartnerIds.mockResolvedValue([]);
    expect(await createSchoolDirectory({ partnersPort }).getByCode('SCH-1')).toMatchObject({
      code: 'SCH-1',
    });
  });

  it('throws a clear error when ports are not wired', async () => {
    await expect(createSchoolDirectory().getByCode('SCH-1')).rejects.toThrow(
      'partnersPort must be provided',
    );
    await expect(createSchoolDirectory().searchSchools({ page: 1, pageSize: 10 }))
      .rejects.toThrow('partnersPort must be provided')
      .catch(() => undefined);

    const { createUnwiredInventoryPort, createUnwiredPartnersPort, createUnwiredPricingPort } =
      await import('../helpers');
    const unwiredPartners = createUnwiredPartnersPort();
    expect(() => unwiredPartners.getByIds({} as never, [1])).toThrow('partnersPort');
    expect(() => unwiredPartners.getByCode({} as never, 'A')).toThrow('partnersPort');
    expect(() => unwiredPartners.lockForUpdate({} as never, 1)).toThrow('partnersPort');

    const unwiredInventory = createUnwiredInventoryPort();
    expect(() => unwiredInventory.getAvailableQuantitiesByVariantIds([1])).toThrow('inventoryPort');
    expect(() => unwiredInventory.getStockFactsByVariantIds([1])).toThrow('inventoryPort');

    const unwiredPricing = createUnwiredPricingPort();
    expect(() => unwiredPricing.getListOffer({} as never, 1)).toThrow('pricingPort');
    expect(() =>
      unwiredPricing.upsertListOffer(
        {} as never,
        1,
        { basisPoints: 100, startsAt: new Date(), endsAt: null },
        new Date(),
      ),
    ).toThrow('pricingPort');
    expect(() => unwiredPricing.deleteListOffer({} as never, 1)).toThrow('pricingPort');
  });

  it('opens the shared connection lazily for the public reader', async () => {
    queryMocks.getSupplyListByPublicCode.mockResolvedValue(undefined);
    expect(
      await createSchoolSupplyListReader({
        partnersPort,
        inventoryPort,
        pricingPort,
      }).getByPublicCode('0123456789abcdef0123456789abcdef'),
    ).toEqual({ success: false, error: 'not-found' });
    expect(connectionMocks.transaction).toHaveBeenCalledOnce();
  });

  it('opens the shared connection lazily for the lifecycle service', async () => {
    queryMocks.listSupplyListsForPartner.mockResolvedValue([]);
    expect(
      await createSchoolSupplyListService({
        partnersPort,
        inventoryPort,
        pricingPort,
      }).listForPartner(reader, 3),
    ).toEqual({
      success: true,
      data: [],
    });
  });

  it('opens the shared connection lazily for the administration reads', async () => {
    queryMocks.listPartnerSchoolProfiles.mockResolvedValue([{ businessPartnerId: 3 }]);
    queryMocks.listSchoolSupplyListRows.mockResolvedValue([
      {
        id: 7,
        businessPartnerId: 3,
        grade: 'G1',
        academicYear: '2026',
        localizedTitle: { en: 'L1' },
        localizedDescription: null,
        status: 'draft',
        publicCode: null,
        itemCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    partnerMocks.getByIds.mockResolvedValue([
      { id: 3, code: 'S3', nameEn: 'School 3', nameAr: 'مدرسة 3', status: 'active' },
    ]);

    const admin = createAdminSchoolSupplyListService({ partnersPort, inventoryPort, pricingPort });
    expect(await admin.listPartnerOptions(reader)).toEqual({
      success: true,
      data: [{ id: 3, nameEn: 'School 3', nameAr: 'مدرسة 3', status: 'active' }],
    });
    expect(await admin.listAll(reader, { status: 'draft' })).toMatchObject({
      success: true,
      data: [expect.objectContaining({ id: 7, businessPartnerCode: 'S3' })],
    });
  });
});

describe('school list factories with an injected database', () => {
  const injected = { transaction: (run: (tx: unknown) => unknown) => run({}) } as never;

  it('uses the injected database for every reader and writer', async () => {
    partnerMocks.getByCode.mockResolvedValue(undefined);
    queryMocks.listSupplyListsForPartner.mockResolvedValue([]);
    queryMocks.listPartnerSchoolProfiles.mockResolvedValue([]);
    expect(
      await createSchoolDirectory({ db: injected, partnersPort }).getByCode('SCH-2'),
    ).toBeNull();
    expect(
      await createSchoolSupplyListService({
        db: injected,
        partnersPort,
        inventoryPort,
        pricingPort,
      }).listForPartner(reader, 3),
    ).toEqual({ success: true, data: [] });
    expect(
      await createAdminSchoolSupplyListService({
        db: injected,
        partnersPort,
        inventoryPort,
        pricingPort,
      }).listPartnerOptions(reader),
    ).toEqual({ success: true, data: [] });
    expect(connectionMocks.transaction).not.toHaveBeenCalled();
  });
});

describe('administration authoring pickers wired by the factory', () => {
  const writer = { ...reader, permissionCodes: [PERMISSION_CODES.ADMIN_SCHOOL_LISTS_WRITE] };

  it('queries specification options and variant candidates through @findeg/catalog', async () => {
    catalogMocks.listAttributeValuesForCategory.mockResolvedValue([
      { attributeKey: 'color', values: ['blue'] },
    ]);
    catalogMocks.findVariantCandidatesForCategory.mockResolvedValue([{ variantId: 5 }]);
    const admin = createAdminSchoolSupplyListService({ partnersPort, inventoryPort, pricingPort });
    expect(await admin.listSpecificationOptions(writer, 2)).toEqual({
      success: true,
      data: [{ attributeKey: 'color', values: ['blue'] }],
    });
    expect(await admin.listVariantCandidates(writer, 2)).toEqual({
      success: true,
      data: [{ variantId: 5 }],
    });
  });
});
