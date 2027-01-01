import { findVariantCandidatesForCategory, listAttributeValuesForCategory } from '@findeg/catalog';
import { AdminSchoolSupplyListService } from '../administration';
import { SchoolDirectory } from '../directory/index';
import { SchoolSupplyListService } from '../lifecycle/index';
import { SchoolSupplyListReader } from '../reader/index';
import { listPartnerSchoolProfiles, listSchoolSupplyListRows } from '../school-list-queries';
import {
  connectionProvider,
  createUnwiredInventoryPort,
  createUnwiredPartnersPort,
  createUnwiredPricingPort,
} from './helpers';
import type {
  IAdminSchoolSupplyListService,
  ISchoolDirectory,
  ISchoolSupplyListReader,
  ISchoolSupplyListService,
  SchoolListPartnerOption,
  SchoolSupplyListDependencies,
  SchoolSupplyListIndexRow,
} from '../../types';

/** Lazy production connection, or an injected database and ports for composition/tests. */
export function createSchoolSupplyListService({
  db,
  clock = () => new Date(),
  partnersPort = createUnwiredPartnersPort(),
  inventoryPort = createUnwiredInventoryPort(),
  pricingPort = createUnwiredPricingPort(),
}: SchoolSupplyListDependencies = {}): ISchoolSupplyListService {
  const getDb = connectionProvider(db);
  return new SchoolSupplyListService(getDb, clock, partnersPort, inventoryPort, pricingPort);
}

/** The anonymous public-code read behind `/lists/[publicCode]`. */
export function createSchoolSupplyListReader({
  db,
  partnersPort = createUnwiredPartnersPort(),
  inventoryPort = createUnwiredInventoryPort(),
  pricingPort = createUnwiredPricingPort(),
}: Pick<
  SchoolSupplyListDependencies,
  'db' | 'partnersPort' | 'inventoryPort' | 'pricingPort'
> = {}): ISchoolSupplyListReader {
  const getDb = connectionProvider(db);
  return new SchoolSupplyListReader(getDb, partnersPort, inventoryPort, pricingPort);
}

/** The Partner School directory behind `/schools`. */
export function createSchoolDirectory({
  db,
  partnersPort = createUnwiredPartnersPort(),
}: Pick<SchoolSupplyListDependencies, 'db' | 'partnersPort'> = {}): ISchoolDirectory {
  const getDb = connectionProvider(db);
  return new SchoolDirectory(getDb, partnersPort);
}

export function createAdminSchoolSupplyListService(
  dependencies: SchoolSupplyListDependencies = {},
): IAdminSchoolSupplyListService {
  const getDb = connectionProvider(dependencies.db);
  const partnersPort = dependencies.partnersPort ?? createUnwiredPartnersPort();

  return new AdminSchoolSupplyListService(
    createSchoolSupplyListService(dependencies),
    async (categoryId) => listAttributeValuesForCategory(categoryId, await getDb()),
    async (categoryId) => findVariantCandidatesForCategory({ categoryId }, await getDb()),
    async (filters): Promise<SchoolSupplyListIndexRow[]> => {
      const db = await getDb();
      const rows = await listSchoolSupplyListRows(db, filters);
      if (rows.length === 0) return [];
      const partnerIds = [...new Set(rows.map((row) => row.businessPartnerId))];
      const partners = await partnersPort.getByIds(db, partnerIds);
      const partnerById = new Map(partners.map((partner) => [partner.id, partner]));
      return rows.flatMap((row) => {
        const partner = partnerById.get(row.businessPartnerId);
        if (!partner) return [];
        return [
          {
            id: row.id,
            businessPartnerId: row.businessPartnerId,
            businessPartnerNameEn: partner.nameEn,
            businessPartnerNameAr: partner.nameAr,
            businessPartnerCode: partner.code,
            businessPartnerStatus: partner.status,
            grade: row.grade,
            academicYear: row.academicYear,
            localizedTitle: row.localizedTitle,
            localizedDescription: row.localizedDescription,
            status: row.status,
            publicCode: row.publicCode,
            itemCount: row.itemCount,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          },
        ];
      });
    },
    async (): Promise<SchoolListPartnerOption[]> => {
      const db = await getDb();
      const profiles = await listPartnerSchoolProfiles(db);
      if (profiles.length === 0) return [];
      const partnerIds = profiles.map((profile) => profile.businessPartnerId);
      const partners = await partnersPort.getByIds(db, partnerIds);
      return partners
        .map((partner) => ({
          id: partner.id,
          nameEn: partner.nameEn,
          nameAr: partner.nameAr,
          status: partner.status,
        }))
        .sort((a, b) => a.id - b.id);
    },
  );
}
