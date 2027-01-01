import type { Id, StockBalance, Warehouse } from '@findeg/domain';
import type { inventoryBalances, warehouses } from '@findeg/db/schema/inventory';

/** Brands a positive safe integer storage ID at the persistence boundary. */
export function domainId<Entity extends string>(value: number): Id<Entity> {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError('Expected a positive safe integer id');
  }
  return value as Id<Entity>;
}

/** Maps an inventory balance row fragment to the domain `StockBalance` shape. */
export function mapStockBalance(
  row: Pick<
    typeof inventoryBalances.$inferSelect,
    'variantId' | 'warehouseId' | 'onHand' | 'reserved'
  >,
): StockBalance {
  return {
    variantId: domainId<'ProductVariant'>(row.variantId),
    warehouseId: domainId<'Warehouse'>(row.warehouseId),
    onHand: row.onHand,
    reserved: row.reserved,
  };
}

/** Maps a warehouse row fragment to the domain `Warehouse` shape. */
export function mapWarehouse(
  row: Pick<typeof warehouses.$inferSelect, 'id' | 'name' | 'isActive'>,
): Warehouse {
  return {
    id: domainId<'Warehouse'>(row.id),
    name: row.name,
    status: row.isActive ? 'active' : 'inactive',
  };
}
