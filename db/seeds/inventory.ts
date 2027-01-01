import { productVariants } from '../src/schema/catalog';
import { inventoryBalances, stockMovements, warehouses } from '../src/schema/inventory';
import type { Db } from '../src/connection';
import { prepareSeedData, ensureParents } from './helpers';

import warehousesData from './data/warehouses.json';
import inventoryBalancesData from './data/inventory_balances.json';
import stockMovementsData from './data/stock_movements.json';

export async function seedInventory(db: Db) {
  console.log('🌱 Seeding Inventory Domain...');

  // Level 1: Warehouses (Independent)
  if (warehousesData.length > 0) {
    console.log('  - Seeding Warehouses...');
    await db.insert(warehouses).values(prepareSeedData(warehouses, warehousesData));
  }

  // Level 2: Inventory Balances (Depends on Catalog Product Variants and Inventory Warehouses)
  if (inventoryBalancesData.length > 0) {
    console.log('  - Seeding Inventory Balances...');
    await ensureParents(db, [
      { table: productVariants, name: '"catalog"."product_variants"' },
      { table: warehouses, name: '"inventory"."warehouses"' },
    ]);
    await db
      .insert(inventoryBalances)
      .values(prepareSeedData(inventoryBalances, inventoryBalancesData));
  }

  // Level 3: Stock Movements (Depends on Catalog Product Variants and Inventory Warehouses)
  if (stockMovementsData.length > 0) {
    console.log('  - Seeding Stock Movements...');
    await ensureParents(db, [
      { table: productVariants, name: '"catalog"."product_variants"' },
      { table: warehouses, name: '"inventory"."warehouses"' },
    ]);
    await db.insert(stockMovements).values(prepareSeedData(stockMovements, stockMovementsData));
  }
}
