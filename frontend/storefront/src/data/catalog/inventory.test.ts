import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getAvailableQuantitiesByVariantIds: vi.fn(),
  getInStockVariantIds: vi.fn(),
  cacheTag: vi.fn(),
  cacheLife: vi.fn(),
}));

vi.mock('next/cache', () => ({
  cacheTag: mocks.cacheTag,
  cacheLife: mocks.cacheLife,
}));

vi.mock('@findeg/inventory', () => ({
  getAvailableQuantitiesByVariantIds: mocks.getAvailableQuantitiesByVariantIds,
  getInStockVariantIds: mocks.getInStockVariantIds,
}));

import type { Product } from './types';
import {
  loadAvailableBaseByVariantId,
  mapProductsWithInventory,
  mapProductsWithLiveInventory,
} from './inventory';

const FORBIDDEN_KEYS = [
  'costPrice',
  'cost_price',
  'warehouseId',
  'warehouseCode',
  'warehouseActive',
  'warehouses',
  'warehouseBalances',
  'onHand',
  'reserved',
  'firstActivatedAt',
  'first_activated_at',
];

function collectAllKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (!value || typeof value !== 'object') return keys;
  if (Array.isArray(value)) {
    for (const item of value) collectAllKeys(item, keys);
    return keys;
  }
  for (const [k, v] of Object.entries(value)) {
    keys.add(k);
    collectAllKeys(v, keys);
  }
  return keys;
}

describe('storefront slim inventory hydration', () => {
  beforeEach(() => {
    mocks.getAvailableQuantitiesByVariantIds.mockReset();
    mocks.getInStockVariantIds.mockReset();
    mocks.cacheTag.mockReset();
    mocks.cacheLife.mockReset();
  });

  it('computes pack-aware sellable units and strips warehouse balances', async () => {
    mocks.getAvailableQuantitiesByVariantIds.mockResolvedValue(new Map([[10, 10]]));
    const product = {
      id: 1,
      slug: 'pencil',
      name: 'Pencil',
      variants: [
        { id: 10, sku: 'PEN-1', basePrice: 5, baseVariantId: null, baseUnitQuantity: 1 },
        { id: 11, sku: 'PEN-12', basePrice: 50, baseVariantId: 10, baseUnitQuantity: 12 },
        { id: 12, sku: 'PEN-5', basePrice: 22, baseVariantId: 10, baseUnitQuantity: 5 },
      ],
    } as unknown as Product;

    const [hydrated] = await mapProductsWithInventory([product], 'en');
    expect(
      hydrated.variants?.map((v) => ({
        id: v.id,
        availableUnits: v.availableUnits,
        inStock: v.inStock,
      })),
    ).toEqual([
      { id: 10, availableUnits: 10, inStock: true },
      { id: 11, availableUnits: 0, inStock: false },
      { id: 12, availableUnits: 2, inStock: true },
    ]);

    const keys = collectAllKeys(JSON.parse(JSON.stringify(hydrated)));
    for (const forbidden of FORBIDDEN_KEYS) {
      expect(keys.has(forbidden), `unexpected leaked key: ${forbidden}`).toBe(false);
    }
    expect(mocks.cacheTag).toHaveBeenCalledWith('catalog:products');
    expect(mocks.cacheLife).toHaveBeenCalledWith({ stale: 60, revalidate: 60, expire: 300 });
  });

  it('hydrates live PDP stock without invoking cache helpers', async () => {
    mocks.getAvailableQuantitiesByVariantIds.mockResolvedValue(new Map([[10, 3]]));
    const product = {
      id: 1,
      slug: 'pencil',
      name: 'Pencil',
      variants: [{ id: 10, sku: 'PEN-1', basePrice: 5, baseVariantId: null, baseUnitQuantity: 1 }],
    } as unknown as Product;

    const [hydrated] = await mapProductsWithLiveInventory([product], 'en');
    expect(hydrated.variants?.[0]?.availableUnits).toBe(3);
    expect(hydrated.variants?.[0]?.inStock).toBe(true);
    expect(mocks.cacheTag).not.toHaveBeenCalled();
    expect(mocks.cacheLife).not.toHaveBeenCalled();
  });

  it('loads available base units map for in-stock base variants', async () => {
    mocks.getInStockVariantIds.mockResolvedValue([10, 20]);
    mocks.getAvailableQuantitiesByVariantIds.mockResolvedValue(
      new Map([
        [10, 10],
        [20, 4],
      ]),
    );

    const map = await loadAvailableBaseByVariantId();
    expect(map.get(10)).toBe(10);
    expect(map.get(20)).toBe(4);
  });
});
