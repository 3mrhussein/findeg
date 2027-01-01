import 'server-only';

import { getAvailableQuantitiesByVariantIds, getStockFactsByVariantIds } from '@findeg/inventory';
import {
  getBusinessPartnerByCode,
  getBusinessPartnersByIds,
  lockBusinessPartnerForUpdate,
} from '@findeg/partners';
import { deleteListOffer, getListOffer, upsertListOffer } from '@findeg/pricing';
import type {
  SchoolListInventoryPort,
  SchoolListPartnersPort,
  SchoolListPricingPort,
} from '@findeg/school-lists';

/**
 * L7 storefront adapters wiring `@findeg/partners`, `@findeg/inventory`, and `@findeg/pricing`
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
