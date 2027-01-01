import type { DbTransaction } from '@findeg/db/queries';
import {
  cleanupDeletedVariantStock as dbCleanupDeletedVariantStock,
  VariantHasStockReservationsError,
} from '@findeg/db/queries/inventory-variant-cleanup';

export { VariantHasStockReservationsError };

/**
 * Refuses deleting variants that hold stock reservations; otherwise deletes their
 * stock movements and inventory balances inside the caller's transaction.
 */
export function cleanupDeletedVariantStock(variantIds: number[], tx: DbTransaction): Promise<void> {
  return dbCleanupDeletedVariantStock(variantIds, tx);
}
