/**
 * Variant deletion guard & cleanup for Inventory.
 *
 * Connection-free: callers pass the active transaction (`tx`) so Inventory participates
 * atomically in product/variant deletion without Catalog importing Inventory.
 */

import { asc, inArray } from 'drizzle-orm';
import { inventoryBalances, stockMovements, stockReservations } from '../../schema';
import type { DbTransaction } from '../db-transaction';

/** Thrown when deleting a variant that still has active stock reservations. */
export class VariantHasStockReservationsError extends Error {
  constructor(public readonly variantIds: number[]) {
    super(
      variantIds.length === 1
        ? `Cannot delete variant #${variantIds[0]} because it has active stock reservations.`
        : `Cannot delete variants (${variantIds.map((id) => `#${id}`).join(', ')}) because they have active stock reservations.`,
    );
    this.name = 'VariantHasStockReservationsError';
  }
}

/**
 * Refuses deletion if any variant has a row in `stock_reservations`; otherwise deletes
 * its `stock_movements` and `inventory_balances` within the caller's transaction.
 */
export async function cleanupDeletedVariantStock(
  variantIds: number[],
  tx: DbTransaction,
): Promise<void> {
  if (variantIds.length === 0) return;

  // Lock balances in the same deterministic order as lockOrderStock so a concurrent
  // checkout cannot insert a reservation between the check below and the delete.
  await tx
    .select({ id: inventoryBalances.id })
    .from(inventoryBalances)
    .where(inArray(inventoryBalances.variantId, variantIds))
    .orderBy(asc(inventoryBalances.variantId), asc(inventoryBalances.warehouseId))
    .for('update');

  const reserved = await tx
    .selectDistinct({ variantId: stockReservations.variantId })
    .from(stockReservations)
    .where(inArray(stockReservations.variantId, variantIds))
    .orderBy(stockReservations.variantId);

  if (reserved.length > 0) {
    throw new VariantHasStockReservationsError(reserved.map((row) => row.variantId));
  }

  await tx.delete(stockMovements).where(inArray(stockMovements.variantId, variantIds));
  await tx.delete(inventoryBalances).where(inArray(inventoryBalances.variantId, variantIds));
}
