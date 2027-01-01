import { describe, expect, it, vi } from 'vitest';

vi.mock('@findeg/db/queries', () => ({ inventoryQueries: { getAllBalances: vi.fn() } }));
vi.mock('@findeg/catalog', () => ({
  createProductService: () => ({}),
}));

import {
  consumeOrderStock,
  createAdminInventoryService,
  createInventoryService,
  deleteUnusedVariantBalances,
  InventoryUpdateSchema as inventoryUpdateSchema,
  lockOrderStock,
  persistOrderStock,
  releaseOrderStock,
  reserveOrderStock,
} from '../index';

describe('@findeg/inventory entries', () => {
  it('creates a fresh read service on every call', () => {
    expect(createInventoryService()).not.toBe(createInventoryService());
  });

  it('creates fresh admin services with the supplied audit port', () => {
    const first = createAdminInventoryService({ logAction: async () => {} });
    expect(first).not.toBe(createAdminInventoryService({ logAction: async () => {} }));
    expect(typeof first.updateStock).toBe('function');
  });

  it('exposes the inventory update schema from the root entry', () => {
    expect(inventoryUpdateSchema.safeParse({ variantId: 1, quantity: 2 }).success).toBe(true);
  });

  it('exposes order-stock and draft-variant cleanup helpers from the root entry', () => {
    expect(typeof lockOrderStock).toBe('function');
    expect(typeof persistOrderStock).toBe('function');
    expect(typeof reserveOrderStock).toBe('function');
    expect(typeof consumeOrderStock).toBe('function');
    expect(typeof releaseOrderStock).toBe('function');
    expect(typeof deleteUnusedVariantBalances).toBe('function');
  });
});
