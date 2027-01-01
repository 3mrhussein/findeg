import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

interface SeedOrder {
  id: number;
  status: string;
}

interface SeedOrderItem {
  orderId: number;
  variantId: number;
  quantity: number;
}

interface SeedBalance {
  variantId: number;
  warehouseId: number;
  reserved: number;
}

interface SeedReservation {
  orderId: number;
  variantId: number;
  warehouseId: number;
  quantity: number;
}

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const readJson = <T>(file: string): T =>
  JSON.parse(readFileSync(path.join(dataDir, file), 'utf8')) as T;

const RESERVED_OR_LATER = new Set(['confirmed', 'processing', 'shipped', 'delivered', 'refunded']);
const CURRENTLY_HELD = new Set(['confirmed', 'processing', 'shipped']);

describe('seeded order and inventory reservation consistency', () => {
  it('ensures every seeded order at confirmed or later has matching reservations and consistent reserved balances', () => {
    const orders = readJson<SeedOrder[]>('orders.json');
    const items = readJson<SeedOrderItem[]>('order_items.json');
    const balances = readJson<SeedBalance[]>('inventory_balances.json');
    const reservationsPath = path.join(dataDir, 'stock_reservations.json');
    const reservations = existsSync(reservationsPath)
      ? readJson<SeedReservation[]>('stock_reservations.json')
      : [];

    const ordersById = new Map(orders.map((order) => [order.id, order]));

    for (const order of orders) {
      if (!RESERVED_OR_LATER.has(order.status)) continue;
      const expectedByVariant = new Map<number, number>();
      for (const item of items.filter((i) => i.orderId === order.id)) {
        expectedByVariant.set(
          item.variantId,
          (expectedByVariant.get(item.variantId) ?? 0) + item.quantity,
        );
      }
      const actualByVariant = new Map<number, number>();
      for (const reservation of reservations.filter((r) => r.orderId === order.id)) {
        actualByVariant.set(
          reservation.variantId,
          (actualByVariant.get(reservation.variantId) ?? 0) + reservation.quantity,
        );
      }
      expect(actualByVariant).toEqual(expectedByVariant);
    }

    const heldByBalance = new Map<string, number>();
    for (const reservation of reservations) {
      const order = ordersById.get(reservation.orderId);
      if (!order || !CURRENTLY_HELD.has(order.status)) continue;
      const key = `${String(reservation.variantId)}:${String(reservation.warehouseId)}`;
      heldByBalance.set(key, (heldByBalance.get(key) ?? 0) + reservation.quantity);
    }

    for (const balance of balances) {
      const key = `${String(balance.variantId)}:${String(balance.warehouseId)}`;
      expect(balance.reserved).toBe(heldByBalance.get(key) ?? 0);
    }
  });
});
