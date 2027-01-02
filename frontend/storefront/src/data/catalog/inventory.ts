import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { getAvailableQuantitiesByVariantIds, getInStockVariantIds } from '@findeg/inventory';
import { mapProduct } from '../helpers/mappers';
import type { Product, Variant } from './types';

function resolveBaseVariantId(variant: Pick<Variant, 'id' | 'baseVariantId'>): number {
  return variant.baseVariantId ?? variant.id;
}

function resolveBaseUnitQuantity(variant: Pick<Variant, 'baseUnitQuantity'>): number {
  const qty = variant.baseUnitQuantity;
  return typeof qty === 'number' && Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 1;
}

function computeSellableUnits(baseAvailableUnits: number, baseUnitQuantity: number): number {
  if (baseAvailableUnits <= 0) return 0;
  return Math.floor(baseAvailableUnits / Math.max(1, baseUnitQuantity));
}

function attachSlimAvailability(
  products: Product[],
  availableByBaseId: Readonly<Record<string, number>>,
  locale: string,
): Product[] {
  return products.map((product) => {
    const variants: Variant[] = (product.variants || []).map((variant) => {
      const baseId = resolveBaseVariantId(variant);
      const baseUnits = availableByBaseId[String(baseId)] ?? 0;
      const availableUnits = computeSellableUnits(baseUnits, resolveBaseUnitQuantity(variant));
      return {
        ...variant,
        availableUnits,
        inStock: availableUnits > 0,
      };
    });
    return mapProduct({ ...product, variants }, locale);
  });
}

function collectBaseVariantIds(products: readonly Product[]): number[] {
  const ids = new Set<number>();
  for (const product of products) {
    for (const variant of product.variants || []) {
      ids.add(resolveBaseVariantId(variant));
    }
  }
  return [...ids];
}

async function fetchAvailableBaseRecord(
  baseVariantIds: readonly number[],
): Promise<Record<string, number>> {
  if (baseVariantIds.length === 0) return {};
  const map = await getAvailableQuantitiesByVariantIds([...baseVariantIds]);
  const record: Record<string, number> = {};
  for (const [id, qty] of map.entries()) {
    record[String(id)] = Math.max(0, qty);
  }
  return record;
}

/**
 * Listing stock batch cached for at most 60s (`stale: 60`, `revalidate: 60`).
 */
export async function getCachedListingAvailabilityByBaseVariantIds(
  sortedBaseVariantIds: readonly number[],
): Promise<Record<string, number>> {
  'use cache';
  cacheTag('catalog:products');
  cacheLife({ stale: 60, revalidate: 60, expire: 300 });
  return fetchAvailableBaseRecord(sortedBaseVariantIds);
}

/**
 * Hydrates slim pack-aware availability onto listing products without exposing
 * per-warehouse balances, `onHand`, `reserved`, or `warehouseCode`.
 */
export async function mapProductsWithInventory(
  products: Product[],
  locale: string,
): Promise<Product[]> {
  if (products.length === 0) return [];
  const baseIds = collectBaseVariantIds(products).sort((a, b) => a - b);
  const availableByBaseId = await getCachedListingAvailabilityByBaseVariantIds(baseIds);
  return attachSlimAvailability(products, availableByBaseId, locale);
}

/**
 * Live (uncached) stock hydration for PDPs so stock reflects real-time availability.
 */
export async function mapProductsWithLiveInventory(
  products: Product[],
  locale: string,
): Promise<Product[]> {
  if (products.length === 0) return [];
  const baseIds = collectBaseVariantIds(products);
  const availableByBaseId = await fetchAvailableBaseRecord(baseIds);
  return attachSlimAvailability(products, availableByBaseId, locale);
}

/**
 * Loads available base units for all currently in-stock base variants to pass
 * into `@findeg/catalog` pack-aware in-stock filtering (`floor(available / baseUnitQuantity) > 0`).
 */
export async function loadAvailableBaseByVariantId(): Promise<Map<number, number>> {
  const inStockBaseIds = await getInStockVariantIds();
  if (inStockBaseIds.length === 0) return new Map();
  return getAvailableQuantitiesByVariantIds(inStockBaseIds);
}
