import type { ProductFilters, SearchSort } from '@findeg/catalog';
import type { ShopPlpSort } from './types';

type SearchParams = Record<string, string | string[] | undefined>;

type ListingSort = NonNullable<ProductFilters['sort']>;
type AttributeFilter = NonNullable<ProductFilters['attributeFilters']>[number];

export const SHOP_PLP_PAGE_SIZES = [24, 48, 96] as const;

export const ATTR_QUERY_PREFIX = 'attr:';

interface ResolvedSort {
  sort: ShopPlpSort;
  backendSort: ListingSort;
  searchSort: SearchSort;
}

const SORT_ALIASES: Record<string, ResolvedSort> = {
  newest: { sort: 'newest', backendSort: 'newest', searchSort: 'newest' },
  relevance: { sort: 'relevance', backendSort: 'newest', searchSort: 'relevance' },
  'price-asc': { sort: 'price-low-high', backendSort: 'price_asc', searchSort: 'price_asc' },
  price_asc: { sort: 'price-low-high', backendSort: 'price_asc', searchSort: 'price_asc' },
  'price-low-high': { sort: 'price-low-high', backendSort: 'price_asc', searchSort: 'price_asc' },
  'price-desc': { sort: 'price-high-low', backendSort: 'price_desc', searchSort: 'price_desc' },
  price_desc: { sort: 'price-high-low', backendSort: 'price_desc', searchSort: 'price_desc' },
  'price-high-low': { sort: 'price-high-low', backendSort: 'price_desc', searchSort: 'price_desc' },
};

export interface ParseShopPlpQueryOptions {
  /** Use `'relevance'` on search pages so unset sort defaults to relevance. */
  defaultSort?: 'newest' | 'relevance';
}

export interface ShopPlpQuery {
  sort: ShopPlpSort;
  backendSort: ListingSort;
  searchSort: SearchSort;
  page: number;
  perPage: number;
  brandIds: number[];
  minPrice?: number;
  maxPrice?: number;
  attributes: Record<string, string[]>;
  attributeFilters: AttributeFilter[];
}

const firstValue = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const toArray = (value: string | string[] | undefined) =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

function positiveInt(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function priceBound(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseAttributeFilters(query: SearchParams): {
  attributes: Record<string, string[]>;
  attributeFilters: AttributeFilter[];
} {
  const attributes: Record<string, string[]> = {};
  const attributeFilters: AttributeFilter[] = [];

  for (const key of Object.keys(query).sort()) {
    if (!key.startsWith(ATTR_QUERY_PREFIX)) continue;
    const attributeKey = key.slice(ATTR_QUERY_PREFIX.length).trim();
    if (!attributeKey) continue;
    const values = toArray(query[key])
      .map((v) => v.trim())
      .filter((v) => v.length > 0);
    if (values.length === 0) continue;
    const uniqueValues = [...new Set(values)];
    attributes[attributeKey] = uniqueValues;
    attributeFilters.push({
      attributeKey,
      operator: 'in',
      value: uniqueValues,
    });
  }

  return { attributes, attributeFilters };
}

/**
 * Reads the PLP/search URL state written by `ShopPlpClient` (`brandId` repeated,
 * `minPrice`/`maxPrice`, `attr:<key>`, `sort`, `page`, `perPage`). Unknown or invalid
 * values fall back to the defaults instead of failing the page.
 */
export function parseShopPlpQuery(
  query: SearchParams,
  options?: ParseShopPlpQueryOptions,
): ShopPlpQuery {
  const defaultSort = options?.defaultSort ?? 'newest';
  const rawSort = firstValue(query.sort);
  const candidate =
    rawSort && Object.hasOwn(SORT_ALIASES, rawSort) ? SORT_ALIASES[rawSort] : undefined;
  const resolved: ResolvedSort =
    candidate && (candidate.sort !== 'relevance' || defaultSort === 'relevance')
      ? candidate
      : SORT_ALIASES[defaultSort]!;
  const perPage = positiveInt(firstValue(query.perPage));
  const { attributes, attributeFilters } = parseAttributeFilters(query);

  return {
    sort: resolved.sort,
    backendSort: resolved.backendSort,
    searchSort: resolved.searchSort,
    page: positiveInt(firstValue(query.page)) ?? 1,
    perPage: SHOP_PLP_PAGE_SIZES.find((size) => size === perPage) ?? SHOP_PLP_PAGE_SIZES[0],
    brandIds: toArray(query.brandId)
      .map((id) => positiveInt(id))
      .filter((id): id is number => id !== undefined),
    minPrice: priceBound(firstValue(query.minPrice)),
    maxPrice: priceBound(firstValue(query.maxPrice)),
    attributes,
    attributeFilters,
  };
}
