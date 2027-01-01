import { describe, expect, it } from 'vitest';
import { domainId, mapSupplyList, mapSupplyListItem } from '../index';

describe('school-lists persistence mapping', () => {
  it('brands valid positive safe integer IDs and rejects invalid values', () => {
    expect(domainId<'SchoolSupplyList'>(7)).toBe(7);
    expect(() => domainId<'SchoolSupplyList'>(0)).toThrow(TypeError);
    expect(() => domainId<'SchoolSupplyList'>(-1)).toThrow(TypeError);
    expect(() => domainId<'SchoolSupplyList'>(1.5)).toThrow(TypeError);
  });

  it('maps supply list rows and items with nullable pointers and specs', () => {
    const list = mapSupplyList({
      id: 1,
      businessPartnerId: 2,
      grade: 'G1',
      academicYear: '2026-2027',
      localizedTitle: { en: 'List' },
      localizedDescription: null,
      heroImageUrl: null,
      status: 'draft',
      publicCode: null,
      sourceListId: 10,
      replacesListId: 11,
      replacedById: 12,
      publishedAt: null,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(list.sourceListId).toBe(10);
    expect(list.replacesListId).toBe(11);
    expect(list.replacedById).toBe(12);
    expect(list.publicCode).toBeNull();

    const itemWithSpec = mapSupplyListItem({
      id: 5,
      listId: 1,
      variantId: 9,
      exactItem: false,
      specification: { categoryId: 3, attributes: { color: 'blue' } },
      required: true,
      quantity: 2,
      localizedLabel: { en: 'Notebook' },
      localizedNote: null,
      sortOrder: 0,
      productNameEnSnapshot: null,
      productNameArSnapshot: null,
      skuSnapshot: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(itemWithSpec.specification).toEqual({ categoryId: 3, attributes: { color: 'blue' } });

    const exactItem = mapSupplyListItem({
      id: 6,
      listId: 1,
      variantId: null,
      exactItem: true,
      specification: { categoryId: 3, attributes: { color: 'blue' } },
      required: false,
      quantity: 1,
      localizedLabel: { en: 'Pen' },
      localizedNote: null,
      sortOrder: 1,
      productNameEnSnapshot: null,
      productNameArSnapshot: null,
      skuSnapshot: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(exactItem.defaultVariantId).toBeNull();
    expect(exactItem.specification).toBeNull();
  });
});
