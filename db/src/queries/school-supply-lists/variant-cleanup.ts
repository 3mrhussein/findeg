/**
 * Variant deletion guard & cleanup for School Supply Lists.
 *
 * Connection-free: callers pass the active transaction (`tx`) so School Lists participates
 * atomically in product/variant deletion without Catalog importing School Lists.
 */

import { and, eq, inArray } from 'drizzle-orm';
import { schoolSupplyListItems, schoolSupplyLists } from '../../schema';
import type { DbTransaction } from '../db-transaction';

/** Thrown when deleting a variant that is the default variant on a published or archived list item. */
export class VariantReferencedByPublishedSupplyListError extends Error {
  constructor(public readonly variantIds: number[]) {
    super(
      variantIds.length === 1
        ? `Cannot delete variant #${variantIds[0]} because it is the default variant on a published or archived school supply list item.`
        : `Cannot delete variants (${variantIds.map((id) => `#${id}`).join(', ')}) because they are default variants on published or archived school supply list items.`,
    );
    this.name = 'VariantReferencedByPublishedSupplyListError';
  }
}

/**
 * Refuses deletion if any variant is the default variant on a published or archived
 * school supply list item; otherwise clears `variantId` on draft list items within
 * the caller's transaction.
 */
export async function cleanupDeletedVariantSupplyLists(
  variantIds: number[],
  tx: DbTransaction,
): Promise<void> {
  if (variantIds.length === 0) return;

  const frozen = await tx
    .selectDistinct({ variantId: schoolSupplyListItems.variantId })
    .from(schoolSupplyListItems)
    .innerJoin(schoolSupplyLists, eq(schoolSupplyListItems.listId, schoolSupplyLists.id))
    .where(
      and(
        inArray(schoolSupplyListItems.variantId, variantIds),
        inArray(schoolSupplyLists.status, ['published', 'archived']),
      ),
    )
    .orderBy(schoolSupplyListItems.variantId);

  const blockedIds = frozen.map((row) => row.variantId).filter((id): id is number => id !== null);

  if (blockedIds.length > 0) {
    throw new VariantReferencedByPublishedSupplyListError(blockedIds);
  }

  const draftListIds = tx
    .select({ id: schoolSupplyLists.id })
    .from(schoolSupplyLists)
    .where(eq(schoolSupplyLists.status, 'draft'));

  await tx
    .update(schoolSupplyListItems)
    .set({ variantId: null })
    .where(
      and(
        inArray(schoolSupplyListItems.variantId, variantIds),
        inArray(schoolSupplyListItems.listId, draftListIds),
      ),
    );
}
