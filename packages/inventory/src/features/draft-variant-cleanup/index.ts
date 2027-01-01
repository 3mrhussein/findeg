import { asc, inArray } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/inventory';
import { inventoryBalances, stockMovements, stockReservations } from '@findeg/db/schema/inventory';
import { DomainError } from '@findeg/domain-errors';
import { resolveInventoryExecutor, type InventoryExecutor } from '../../helpers/database';

type SchemaTransaction = Parameters<
  Parameters<PostgresJsDatabase<typeof schema>['transaction']>[0]
>[0];

// Structural surface avoids Drizzle's invariant `schema.relations` mismatch when callers
// pass a full-schema transaction handle (e.g., `BeforeDeleteVariants`).
export type InventoryTransaction = Pick<SchemaTransaction, 'select' | 'delete' | 'rollback'>;

/** Thrown when deleting balances for variants that still have stock movements or reservations. */
export class VariantHasInventoryHistoryError extends DomainError {
  constructor(readonly variantIds: number[]) {
    super(
      'VARIANT_HAS_INVENTORY_HISTORY',
      `Cannot delete inventory balances for variants with existing movements or reservations: ${variantIds.join(', ')}`,
      { statusCode: 409, variantIds },
    );
  }
}

/**
 * Removes unused inventory_balances rows for draft variants inside the caller's transaction.
 * Locks target balance rows FOR UPDATE first and aborts without deleting if any stock movement
 * or reservation references those variants.
 */
export async function deleteUnusedVariantBalances(
  tx: InventoryTransaction,
  variantIds: number[],
): Promise<void> {
  const uniqueIds = [...new Set(variantIds)].sort((a, b) => a - b);
  if (uniqueIds.length === 0) return;

  await tx
    .select({ id: inventoryBalances.id })
    .from(inventoryBalances)
    .where(inArray(inventoryBalances.variantId, uniqueIds))
    .orderBy(asc(inventoryBalances.variantId), asc(inventoryBalances.warehouseId))
    .for('update');

  const movementRows = await tx
    .select({ variantId: stockMovements.variantId })
    .from(stockMovements)
    .where(inArray(stockMovements.variantId, uniqueIds));

  const reservationRows = await tx
    .select({ variantId: stockReservations.variantId })
    .from(stockReservations)
    .where(inArray(stockReservations.variantId, uniqueIds));

  const referencedIds = [
    ...new Set([...movementRows, ...reservationRows].map((row) => row.variantId)),
  ].sort((a, b) => a - b);

  if (referencedIds.length > 0) {
    throw new VariantHasInventoryHistoryError(referencedIds);
  }

  await tx.delete(inventoryBalances).where(inArray(inventoryBalances.variantId, uniqueIds));
}

/**
 * Returns the subset of `variantIds` that have any stock movements or reservations.
 * Used by the app seam before calling catalogue delete or pack-relink commands.
 */
export async function getVariantIdsWithStockHistory(
  variantIds: readonly number[],
  executor?: InventoryExecutor | Pick<InventoryTransaction, 'select'>,
): Promise<Set<number>> {
  const uniqueIds = [...new Set(variantIds)].sort((a, b) => a - b);
  if (uniqueIds.length === 0) return new Set();

  const exec = executor ?? (await resolveInventoryExecutor());
  const [movementRows, reservationRows] = await Promise.all([
    exec
      .select({ variantId: stockMovements.variantId })
      .from(stockMovements)
      .where(inArray(stockMovements.variantId, uniqueIds)),
    exec
      .select({ variantId: stockReservations.variantId })
      .from(stockReservations)
      .where(inArray(stockReservations.variantId, uniqueIds)),
  ]);

  return new Set([...movementRows, ...reservationRows].map((row) => row.variantId));
}
