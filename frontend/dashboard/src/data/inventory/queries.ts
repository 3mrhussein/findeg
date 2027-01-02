import 'server-only';
/**
 * Inventory Queries (Dashboard Data Layer)
 *
 * Composes `@findeg/inventory` stock rows with `@findeg/catalog` metadata in parallel
 * batch-by-ID calls (zero `@findeg/catalog` dependency inside `@findeg/inventory`).
 */

import { createProductService, getVariantsByIds, type Product } from '@findeg/catalog';
import { getLowStock } from '@findeg/inventory';

async function hydrateLowStockProducts(
  threshold?: number,
  limit?: number,
  offset: number = 0,
): Promise<{ products: Product[]; total: number }> {
  const lowStockRows = await getLowStock(threshold);
  if (lowStockRows.length === 0) return { products: [], total: 0 };

  const uniqueVariantIds = [...new Set(lowStockRows.map((row) => row.variantId))];
  const variantRows = await getVariantsByIds(uniqueVariantIds);
  const productIds = [...new Set(variantRows.map((variant) => variant.productId))];
  const pageIds =
    limit !== undefined ? productIds.slice(offset, offset + limit) : productIds.slice(offset);
  if (pageIds.length === 0) return { products: [], total: productIds.length };

  const productService = createProductService();
  const products = await productService.getByIds(pageIds);
  return { products, total: productIds.length };
}

/**
 * Get products with inventory info (uncached staff read — shop orders mutate stock externally).
 */
export async function getInventoryWithProducts(options?: {
  includeZeroStock?: boolean;
  limit?: number;
  offset?: number;
}) {
  if (options?.includeZeroStock) {
    return hydrateLowStockProducts(undefined, options.limit, options.offset ?? 0);
  }
  const productService = createProductService();
  return productService.getFilteredProducts({
    limit: options?.limit ?? 50,
    offset: options?.offset ?? 0,
    sort: 'newest',
  });
}

/**
 * Get low stock alerts hydrated with product metadata (uncached staff read).
 */
export async function getLowStockAlerts(threshold: number = 10) {
  const { products } = await hydrateLowStockProducts(threshold);
  return products;
}
