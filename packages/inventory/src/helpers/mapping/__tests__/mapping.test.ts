import { describe, expect, it } from 'vitest';
import { domainId, mapStockBalance, mapWarehouse } from '../index';

describe('inventory mapping helpers', () => {
  it('validates positive safe integer ids', () => {
    expect(domainId<'Warehouse'>(5)).toBe(5);
    expect(() => domainId<'Warehouse'>(0)).toThrow(TypeError);
    expect(() => domainId<'Warehouse'>(-1)).toThrow(TypeError);
    expect(() => domainId<'Warehouse'>(1.5)).toThrow(TypeError);
  });

  it('maps stock balances and active/inactive warehouses', () => {
    expect(mapStockBalance({ variantId: 2, warehouseId: 3, onHand: 10, reserved: 4 })).toEqual({
      variantId: 2,
      warehouseId: 3,
      onHand: 10,
      reserved: 4,
    });
    expect(mapWarehouse({ id: 3, name: 'Main', isActive: true })).toEqual({
      id: 3,
      name: 'Main',
      status: 'active',
    });
    expect(mapWarehouse({ id: 4, name: 'Old', isActive: false })).toEqual({
      id: 4,
      name: 'Old',
      status: 'inactive',
    });
  });
});
