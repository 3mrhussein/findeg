import type { DbTransaction } from '@findeg/db/queries';
import {
  cleanupDeletedVariantSupplyLists as dbCleanupDeletedVariantSupplyLists,
  VariantReferencedByPublishedSupplyListError,
} from '@findeg/db/queries/school-supply-lists';

export { VariantReferencedByPublishedSupplyListError };

/**
 * Refuses deleting variants that are the default variant on a published or archived
 * school supply list item; otherwise clears `variantId` on draft items inside the
 * caller's transaction.
 */
export function cleanupDeletedVariantSupplyLists(
  variantIds: number[],
  tx: DbTransaction,
): Promise<void> {
  return dbCleanupDeletedVariantSupplyLists(variantIds, tx);
}
