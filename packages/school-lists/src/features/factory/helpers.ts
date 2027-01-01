import type {
  SchoolListInventoryPort,
  SchoolListPartnersPort,
  SchoolListPricingPort,
  SchoolSupplyListDatabase,
} from '../../types';
import { resolveSchoolListDatabase } from '../../helpers/database';

/** Resolve an injected connection or load the production connection on first use. */
export function connectionProvider(db?: SchoolSupplyListDatabase) {
  return db ? () => Promise.resolve(db) : resolveSchoolListDatabase;
}

function missingPort(portName: string): never {
  throw new Error(`SchoolSupplyList ${portName} must be provided at the composition root`);
}

export function createUnwiredPartnersPort(): SchoolListPartnersPort {
  return {
    getByIds: () => missingPort('partnersPort'),
    getByCode: () => missingPort('partnersPort'),
    lockForUpdate: () => missingPort('partnersPort'),
  };
}

export function createUnwiredInventoryPort(): SchoolListInventoryPort {
  return {
    getAvailableQuantitiesByVariantIds: () => missingPort('inventoryPort'),
    getStockFactsByVariantIds: () => missingPort('inventoryPort'),
  };
}

export function createUnwiredPricingPort(): SchoolListPricingPort {
  return {
    getListOffer: () => missingPort('pricingPort'),
    upsertListOffer: () => missingPort('pricingPort'),
    deleteListOffer: () => missingPort('pricingPort'),
  };
}
