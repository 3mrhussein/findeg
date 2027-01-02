import { describe, expect, it } from 'vitest';
import { stripSensitiveCatalogFields } from './queries';

const FORBIDDEN_KEYS = [
  'costPrice',
  'cost_price',
  'inventory',
  'warehouses',
  'warehouseBalances',
  'warehouse_balances',
  'firstActivatedAt',
  'first_activated_at',
] as const;

function collectKeysRecursive(value: unknown, keys = new Set<string>()): Set<string> {
  if (value === null || value === undefined || typeof value !== 'object') return keys;
  if (Array.isArray(value)) {
    for (const item of value) collectKeysRecursive(item, keys);
    return keys;
  }
  for (const [key, entry] of Object.entries(value)) {
    keys.add(key);
    collectKeysRecursive(entry, keys);
  }
  return keys;
}

describe('storefront slim catalog DTO sanitizer', () => {
  it('recursively removes costPrice, warehouse balances, and firstActivatedAt keys', () => {
    const raw = {
      id: 7,
      slug: 'hb-pencil',
      name: 'HB Pencil',
      firstActivatedAt: '2027-01-01T00:00:00.000Z',
      first_activated_at: '2027-01-01T00:00:00.000Z',
      variants: [
        {
          id: 10,
          sku: 'PEN-HB-1',
          basePrice: 12,
          costPrice: 5.5,
          cost_price: 5.5,
          inventory: [{ warehouseId: 1, onHand: 100 }],
          warehouses: [{ id: 1, code: 'MAIN' }],
          warehouseBalances: [{ warehouseId: 1, onHand: 100, reserved: 4 }],
          warehouse_balances: [{ warehouseId: 1, onHand: 100, reserved: 4 }],
          availableUnits: 96,
          inStock: true,
        },
      ],
    };

    const sanitized = stripSensitiveCatalogFields(raw);
    const serialized = JSON.parse(JSON.stringify(sanitized));
    const keys = collectKeysRecursive(serialized);

    for (const forbidden of FORBIDDEN_KEYS) {
      expect(keys.has(forbidden), `found forbidden key ${forbidden}`).toBe(false);
    }
    expect(serialized.variants[0].availableUnits).toBe(96);
    expect(serialized.variants[0].inStock).toBe(true);
    expect(serialized.variants[0].basePrice).toBe(12);
  });
});
