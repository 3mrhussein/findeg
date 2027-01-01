import 'server-only';

import { getAvailableQuantitiesByVariantIds, getStockFactsByVariantIds } from '@findeg/inventory';
import {
  createPartnerMembershipServices,
  getBusinessPartnerByCode,
  getBusinessPartnersByIds,
  lockBusinessPartnerForUpdate,
  type PartnerMembershipDependencies,
  type PartnerSchoolProfilePort,
} from '@findeg/partners';
import { deleteListOffer, getListOffer, upsertListOffer } from '@findeg/pricing';
import {
  getPartnerSchoolProfile,
  upsertPartnerSchoolProfile,
  type SchoolListInventoryPort,
  type SchoolListPartnersPort,
  type SchoolListPricingPort,
} from '@findeg/school-lists';

/**
 * L7 adapter wiring `school_lists.partner_school_profiles` (owned by `@findeg/school-lists`)
 * into `@findeg/partners`.
 */
export const partnerSchoolProfilePort: PartnerSchoolProfilePort = {
  getByPartnerId: (executor, businessPartnerId) =>
    getPartnerSchoolProfile(executor, businessPartnerId),
  upsert: (tx, values) =>
    upsertPartnerSchoolProfile(tx as Parameters<typeof upsertPartnerSchoolProfile>[0], values),
};

/**
 * L7 adapters wiring `@findeg/partners`, `@findeg/inventory`, and `@findeg/pricing`
 * into `@findeg/school-lists` without violating the L0–L6 context DAG.
 */
export const schoolListPorts: {
  partnersPort: SchoolListPartnersPort;
  inventoryPort: SchoolListInventoryPort;
  pricingPort: SchoolListPricingPort;
} = {
  partnersPort: {
    getByIds: (executor, ids) => getBusinessPartnersByIds(executor, ids),
    getByCode: (executor, code) => getBusinessPartnerByCode(executor, code),
    lockForUpdate: (tx, id) => lockBusinessPartnerForUpdate(tx, id),
  },
  inventoryPort: {
    getAvailableQuantitiesByVariantIds: (variantIds, executor) =>
      getAvailableQuantitiesByVariantIds(variantIds, executor),
    getStockFactsByVariantIds: (variantIds, executor) =>
      getStockFactsByVariantIds(variantIds, executor),
  },
  pricingPort: {
    getListOffer: (executor, listId, options) => getListOffer(executor, listId, options),
    upsertListOffer: (tx, listId, terms, now) => upsertListOffer(tx, listId, terms, now),
    deleteListOffer: (tx, listId) => deleteListOffer(tx, listId),
  },
};

export function createDashboardPartnerServices(
  overrides: Omit<PartnerMembershipDependencies, 'schoolProfilePort'> = {},
) {
  return createPartnerMembershipServices({
    ...overrides,
    schoolProfilePort: partnerSchoolProfilePort,
  });
}
