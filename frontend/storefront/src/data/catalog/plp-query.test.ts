import { describe, expect, it } from 'vitest';
import { parseShopPlpQuery } from './plp-query';

describe('parseShopPlpQuery', () => {
  it('defaults to the first page of the newest products, unfiltered', () => {
    expect(parseShopPlpQuery({})).toEqual({
      sort: 'newest',
      backendSort: 'newest',
      searchSort: 'newest',
      page: 1,
      perPage: 24,
      brandIds: [],
      minPrice: undefined,
      maxPrice: undefined,
      attributes: {},
      attributeFilters: [],
    });
  });

  it('defaults to relevance when defaultSort is relevance (search mode)', () => {
    expect(parseShopPlpQuery({}, { defaultSort: 'relevance' })).toMatchObject({
      sort: 'relevance',
      searchSort: 'relevance',
    });
    expect(parseShopPlpQuery({ sort: 'relevance' }, { defaultSort: 'relevance' })).toMatchObject({
      sort: 'relevance',
      searchSort: 'relevance',
    });
    // Non-search browse falls back to newest if relevance is passed.
    expect(parseShopPlpQuery({ sort: 'relevance' })).toMatchObject({
      sort: 'newest',
      backendSort: 'newest',
    });
  });

  it('reads repeated brandId params, dropping invalid ids', () => {
    expect(parseShopPlpQuery({ brandId: ['3', 'x', '7', '-1'] }).brandIds).toEqual([3, 7]);
    expect(parseShopPlpQuery({ brandId: '5' }).brandIds).toEqual([5]);
  });

  it('reads a price range, ignoring non-numeric or negative bounds', () => {
    expect(parseShopPlpQuery({ minPrice: '10', maxPrice: '25.5' })).toMatchObject({
      minPrice: 10,
      maxPrice: 25.5,
    });
    expect(parseShopPlpQuery({ minPrice: 'abc', maxPrice: '-4' })).toMatchObject({
      minPrice: undefined,
      maxPrice: undefined,
    });
  });

  it('maps storefront sort aliases to listing and search sorts, falling back to newest', () => {
    const backend = (sort: string) => parseShopPlpQuery({ sort }).backendSort;
    expect(backend('price-low-high')).toBe('price_asc');
    expect(backend('price-asc')).toBe('price_asc');
    expect(backend('price_asc')).toBe('price_asc');
    expect(backend('price-high-low')).toBe('price_desc');
    expect(backend('price-desc')).toBe('price_desc');
    expect(backend('price_desc')).toBe('price_desc');
    expect(parseShopPlpQuery({ sort: 'popular' })).toMatchObject({
      sort: 'newest',
      backendSort: 'newest',
    });
    expect(parseShopPlpQuery({ sort: 'bogus' })).toMatchObject({
      sort: 'newest',
      backendSort: 'newest',
    });
  });

  it('parses attr:<key> query params into attributeFilters', () => {
    expect(
      parseShopPlpQuery({
        'attr:ink_color': ['blue', 'black', 'blue'],
        'attr:tip_size_mm': '0.7',
        'attr:empty': '  ',
      }),
    ).toMatchObject({
      attributes: {
        ink_color: ['blue', 'black'],
        tip_size_mm: ['0.7'],
      },
      attributeFilters: [
        { attributeKey: 'ink_color', operator: 'in', value: ['blue', 'black'] },
        { attributeKey: 'tip_size_mm', operator: 'in', value: ['0.7'] },
      ],
    });
  });

  it('accepts only offered page sizes and positive pages', () => {
    expect(parseShopPlpQuery({ page: '3', perPage: '48' })).toMatchObject({
      page: 3,
      perPage: 48,
    });
    expect(parseShopPlpQuery({ page: '0', perPage: '1000' })).toMatchObject({
      page: 1,
      perPage: 24,
    });
  });
});
