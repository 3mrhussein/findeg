import { productVariants } from '../src/schema/catalog';
import { addresses, users } from '../src/schema/identity';
import { orderItems, orders } from '../src/schema/orders';
import { discountRules } from '../src/schema/pricing';
import type { Db } from '../src/connection';
import { prepareSeedData, ensureParents } from './helpers';

import discountRulesData from './data/discount_rules.json';
import addressesData from './data/addresses.json';
import ordersData from './data/orders.json';
import orderItemsData from './data/order_items.json';

export async function seedSales(db: Db) {
  console.log('🌱 Seeding Sales Domain...');

  // Level 1: Discount Rules (Independent)
  if (discountRulesData.length > 0) {
    console.log('  - Seeding Discount Rules...');
    await db.insert(discountRules).values(prepareSeedData(discountRules, discountRulesData));
  }

  // Level 2: Addresses (Depends on Identity Users)
  if (addressesData.length > 0) {
    console.log('  - Seeding Addresses...');
    if (addressesData.some((a) => a.userId)) {
      await ensureParents(db, [{ table: users, name: '"identity"."users"' }]);
    }
    await db.insert(addresses).values(prepareSeedData(addresses, addressesData));
  }

  // Level 3: Orders (Depends on Identity Users)
  if (ordersData.length > 0) {
    console.log('  - Seeding Orders...');
    await ensureParents(db, [{ table: users, name: '"identity"."users"' }]);
    await db.insert(orders).values(prepareSeedData(orders, ordersData));
  }

  // Level 4: Order Items (Depends on Orders and Catalog Product Variants)
  if (orderItemsData.length > 0) {
    console.log('  - Seeding Order Items...');
    await ensureParents(db, [
      { table: orders, name: '"orders"."orders"' },
      { table: productVariants, name: '"catalog"."product_variants"' },
    ]);
    await db.insert(orderItems).values(prepareSeedData(orderItems, orderItemsData));
  }
}
