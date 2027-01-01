import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import type { StockBalance, Warehouse } from '@findeg/domain';
import { inventoryBalances, warehouses } from '@findeg/db/schema/inventory';
import { resolveInventoryExecutor, type InventoryExecutor } from '../../../../helpers/database';
import { mapStockBalance, mapWarehouse } from '../../../../helpers/mapping';
import { sellableUnitsSql } from '../stock-sql';

/** SQL subquery equivalent of domain `availableStock` summed per variant across active warehouses. */
export function availableStockByVariant(exec: InventoryExecutor) {
  return exec
    .select({
      variantId: inventoryBalances.variantId,
      available:
        sql<number>`sum(${sellableUnitsSql(inventoryBalances.onHand, inventoryBalances.reserved, warehouses.isActive)})`
          .mapWith(Number)
          .as('available'),
    })
    .from(inventoryBalances)
    .innerJoin(warehouses, eq(warehouses.id, inventoryBalances.warehouseId))
    .where(eq(warehouses.isActive, true))
    .groupBy(inventoryBalances.variantId)
    .as('availability');
}

/**
 * Available sellable units (`max(onHand - reserved, 0)`) summed across active warehouses
 * for a batch of variants in one query. Variants with no active balances are omitted (0 stock).
 */
export async function getAvailableQuantitiesByVariantIds(
  variantIds: number[],
  executor?: InventoryExecutor,
): Promise<Map<number, number>> {
  if (variantIds.length === 0) return new Map();
  const exec = await resolveInventoryExecutor(executor);
  const rows = await exec
    .select({
      variantId: inventoryBalances.variantId,
      available:
        sql<number>`coalesce(sum(${sellableUnitsSql(inventoryBalances.onHand, inventoryBalances.reserved, warehouses.isActive)}), 0)`.mapWith(
          Number,
        ),
    })
    .from(inventoryBalances)
    .innerJoin(warehouses, eq(warehouses.id, inventoryBalances.warehouseId))
    .where(and(inArray(inventoryBalances.variantId, variantIds), eq(warehouses.isActive, true)))
    .groupBy(inventoryBalances.variantId);
  return new Map(rows.map((row) => [row.variantId, row.available]));
}

/**
 * Batch sellable stock totals across active warehouses per variant ID.
 * Mirrors `getAvailableQuantitiesByVariantIds` for admin product listing hydration.
 */
export function getStockTotalsByVariantIds(
  variantIds: number[],
  executor?: InventoryExecutor,
): Promise<Map<number, number>> {
  return getAvailableQuantitiesByVariantIds(variantIds, executor);
}

/**
 * Returns all variant IDs with strictly positive sellable stock across active warehouses.
 */
export async function getInStockVariantIds(executor?: InventoryExecutor): Promise<number[]> {
  const exec = await resolveInventoryExecutor(executor);
  const availability = availableStockByVariant(exec);
  const rows = await exec
    .select({ variantId: availability.variantId })
    .from(availability)
    .where(gt(availability.available, 0));
  return rows.map((row) => row.variantId);
}

/**
 * Raw domain balances and warehouses for a batch of variants (for school-list publication checks).
 */
export async function getStockFactsByVariantIds(
  variantIds: number[],
  executor?: InventoryExecutor,
): Promise<{ balances: StockBalance[]; warehouses: Warehouse[] }> {
  if (variantIds.length === 0) return { balances: [], warehouses: [] };
  const exec = await resolveInventoryExecutor(executor);
  const rows = await exec
    .select({ balance: inventoryBalances, warehouse: warehouses })
    .from(inventoryBalances)
    .innerJoin(warehouses, eq(warehouses.id, inventoryBalances.warehouseId))
    .where(inArray(inventoryBalances.variantId, variantIds));
  return {
    balances: rows.map(({ balance }) => mapStockBalance(balance)),
    warehouses: [
      ...new Map(rows.map(({ warehouse }) => [warehouse.id, mapWarehouse(warehouse)])).values(),
    ],
  };
}
