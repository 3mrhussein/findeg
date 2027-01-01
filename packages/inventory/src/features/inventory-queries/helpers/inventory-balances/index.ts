import { and, desc, eq, gt, lte, sql } from 'drizzle-orm';
import { availableStock, LOW_STOCK_MAX_UNITS } from '@findeg/domain';
import { inventoryBalances, stockMovements, warehouses } from '@findeg/db/schema/inventory';
import {
  resolveInventoryExecutor,
  withInventoryTransaction,
  type InventoryExecutor,
} from '../../../../helpers/database';
import { domainId, mapStockBalance, mapWarehouse } from '../../../../helpers/mapping';
import { availableStockByVariant } from '../availability';

export type InventoryBalanceRow = typeof inventoryBalances.$inferSelect;
export type StockMovementRow = typeof stockMovements.$inferSelect;
export type WarehouseRow = typeof warehouses.$inferSelect;

export interface InventoryBalanceResult {
  variantId: number;
  warehouseId: number;
  warehouseCode: string;
  isActive: boolean;
  onHand: number;
  reserved: number;
  available: number;
}

export interface StockMovementInput {
  movementType: string;
  quantity: number;
  referenceType?: string | null;
  referenceId?: string | null;
  notes?: string | null;
  createdBy?: number | null;
}

/**
 * Gets the inventory balance for a variant, optionally scoped to one warehouse.
 */
export async function getBalance(
  variantId: number,
  warehouseId?: number,
  executor?: InventoryExecutor,
): Promise<InventoryBalanceResult | null> {
  const exec = await resolveInventoryExecutor(executor);
  const conditions = [eq(inventoryBalances.variantId, variantId)];
  if (warehouseId) {
    conditions.push(eq(inventoryBalances.warehouseId, warehouseId));
  }

  const rows = await exec
    .select({
      variantId: inventoryBalances.variantId,
      warehouseId: inventoryBalances.warehouseId,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
      isActive: warehouses.isActive,
      onHand: inventoryBalances.onHand,
      reserved: inventoryBalances.reserved,
    })
    .from(inventoryBalances)
    .innerJoin(warehouses, eq(inventoryBalances.warehouseId, warehouses.id))
    .where(and(...conditions))
    .limit(1);

  const result = rows.at(0);
  if (!result) return null;

  return {
    ...result,
    available: availableStock(
      domainId<'ProductVariant'>(result.variantId),
      [mapStockBalance(result)],
      [
        mapWarehouse({
          id: result.warehouseId,
          name: result.warehouseName,
          isActive: result.isActive,
        }),
      ],
    ),
  };
}

/**
 * Gets all warehouse balances for a variant.
 */
export async function getAllBalances(
  variantId: number,
  executor?: InventoryExecutor,
): Promise<InventoryBalanceResult[]> {
  const exec = await resolveInventoryExecutor(executor);
  const results = await exec
    .select({
      variantId: inventoryBalances.variantId,
      warehouseId: inventoryBalances.warehouseId,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
      isActive: warehouses.isActive,
      onHand: inventoryBalances.onHand,
      reserved: inventoryBalances.reserved,
    })
    .from(inventoryBalances)
    .innerJoin(warehouses, eq(inventoryBalances.warehouseId, warehouses.id))
    .where(eq(inventoryBalances.variantId, variantId));

  return results.map((r) => ({
    ...r,
    available: availableStock(
      domainId<'ProductVariant'>(r.variantId),
      [mapStockBalance(r)],
      [mapWarehouse({ id: r.warehouseId, name: r.warehouseName, isActive: r.isActive })],
    ),
  }));
}

/**
 * Adjusts stock and records a movement atomically inside the caller's transaction (or a new one).
 */
export async function adjustStock(
  variantId: number,
  warehouseId: number,
  movement: StockMovementInput,
  tx?: InventoryExecutor,
): Promise<void> {
  return withInventoryTransaction(tx, async (activeTx) => {
    await activeTx
      .insert(inventoryBalances)
      .values({ variantId, warehouseId, onHand: 0, reserved: 0 })
      .onConflictDoNothing({
        target: [inventoryBalances.variantId, inventoryBalances.warehouseId],
      });
    await activeTx
      .update(inventoryBalances)
      .set({
        onHand: sql`${inventoryBalances.onHand} + ${movement.quantity}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryBalances.variantId, variantId),
          eq(inventoryBalances.warehouseId, warehouseId),
        ),
      );

    await activeTx.insert(stockMovements).values({
      variantId,
      warehouseId,
      movementType: movement.movementType,
      quantity: movement.quantity,
      referenceType: movement.referenceType,
      referenceId: movement.referenceId,
      notes: movement.notes,
      createdBy: movement.createdBy,
    });
  });
}

/**
 * Reserves stock with a row lock inside the caller's transaction (or a new one).
 */
export async function reserveStock(
  variantId: number,
  warehouseId: number,
  quantity: number,
  orderId: string,
  tx?: InventoryExecutor,
): Promise<boolean> {
  return withInventoryTransaction(tx, async (activeTx) => {
    const balanceRows = await activeTx
      .select()
      .from(inventoryBalances)
      .where(
        and(
          eq(inventoryBalances.variantId, variantId),
          eq(inventoryBalances.warehouseId, warehouseId),
        ),
      )
      .for('update');
    const balance = balanceRows.at(0);

    const warehouseRows = await activeTx
      .select()
      .from(warehouses)
      .where(eq(warehouses.id, warehouseId));
    const warehouse = warehouseRows.at(0);

    const available =
      balance && warehouse
        ? availableStock(
            domainId<'ProductVariant'>(variantId),
            [mapStockBalance(balance)],
            [mapWarehouse(warehouse)],
          )
        : 0;
    if (available < quantity) return false;

    await activeTx
      .update(inventoryBalances)
      .set({ reserved: sql`${inventoryBalances.reserved} + ${quantity}` })
      .where(
        and(
          eq(inventoryBalances.variantId, variantId),
          eq(inventoryBalances.warehouseId, warehouseId),
        ),
      );

    await activeTx.insert(stockMovements).values({
      variantId,
      warehouseId,
      movementType: 'reserve',
      quantity,
      referenceType: 'order',
      referenceId: orderId,
      notes: `Reservation for order ${orderId}`,
    });

    return true;
  });
}

/**
 * Releases a stock reservation atomically inside the caller's transaction (or a new one).
 */
export async function releaseReservation(
  variantId: number,
  warehouseId: number,
  quantity: number,
  orderId: string,
  tx?: InventoryExecutor,
): Promise<void> {
  await withInventoryTransaction(tx, async (activeTx) => {
    await activeTx
      .update(inventoryBalances)
      .set({
        reserved: sql`${inventoryBalances.reserved} - ${quantity}`,
      })
      .where(
        and(
          eq(inventoryBalances.variantId, variantId),
          eq(inventoryBalances.warehouseId, warehouseId),
        ),
      );

    await activeTx.insert(stockMovements).values({
      variantId,
      warehouseId,
      movementType: 'unreserve',
      quantity,
      referenceType: 'order',
      referenceId: orderId,
      notes: `Release reservation for order ${orderId}`,
    });
  });
}

/**
 * Low stock is measured per variant across active warehouses using `inventory.*` tables only.
 * Variant metadata is batch-hydrated through `@findeg/catalog`'s public `getVariantsByIds`.
 */
export async function getLowStock(threshold = LOW_STOCK_MAX_UNITS, executor?: InventoryExecutor) {
  const exec = await resolveInventoryExecutor(executor);
  const availability = availableStockByVariant(exec);
  const rows = await exec
    .select({
      variantId: inventoryBalances.variantId,
      balance: inventoryBalances,
      warehouseCode: warehouses.code,
      warehouseName: warehouses.name,
      isActive: warehouses.isActive,
      available: availability.available,
    })
    .from(inventoryBalances)
    .innerJoin(availability, eq(availability.variantId, inventoryBalances.variantId))
    .innerJoin(warehouses, eq(warehouses.id, inventoryBalances.warehouseId))
    .where(
      and(
        eq(warehouses.isActive, true),
        gt(availability.available, 0),
        lte(availability.available, threshold),
      ),
    )
    .orderBy(desc(inventoryBalances.variantId), inventoryBalances.warehouseId);

  if (rows.length === 0) return [];

  const uniqueVariantIds = [...new Set(rows.map((row) => row.variantId))];
  const { getVariantsByIds } = await import('@findeg/catalog');
  const variantRows = await getVariantsByIds(uniqueVariantIds);
  const variantById = new Map(variantRows.map((variant) => [variant.id, variant]));

  return rows
    .map((row) => {
      const variant = variantById.get(row.variantId);
      if (!variant) return null;
      return {
        variant,
        available: row.available,
        balance: {
          variantId: row.balance.variantId,
          warehouseId: row.balance.warehouseId,
          warehouseCode: row.warehouseCode,
          isActive: row.isActive,
          onHand: row.balance.onHand,
          reserved: row.balance.reserved,
          available: availableStock(
            domainId<'ProductVariant'>(row.balance.variantId),
            [mapStockBalance(row.balance)],
            [
              mapWarehouse({
                id: row.balance.warehouseId,
                name: row.warehouseName,
                isActive: row.isActive,
              }),
            ],
          ),
        },
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
}
