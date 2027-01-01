/**
 * Product Queries (Dashboard Data Layer)
 *
 * Uncached staff reads calling `@findeg/catalog` directly.
 */
import 'server-only';
import {
  createProductService,
  getAdminProductForEdit,
  getAdminProductsList,
  type ProductEditData,
  type ProductListFilters,
  type ProductListResult,
} from '@findeg/catalog';
import { getStockTotalsByVariantIds } from '@findeg/inventory';
import { type Locale } from '@findeg/domain';

export async function getProducts(
  _locale: string,
  filters?: ProductListFilters,
): Promise<ProductListResult> {
  return getAdminProductsList(filters || {}, undefined, getStockTotalsByVariantIds);
}

export async function getProductById(id: number, locale: string) {
  const products = createProductService();
  return products.getById(id, locale as Locale);
}

export async function getProductForEdit(id: number): Promise<ProductEditData | null> {
  return getAdminProductForEdit(id);
}

export async function searchProducts(query: string, locale: string, _filters?: unknown) {
  const products = createProductService();
  return products.searchProducts(query, locale as Locale);
}
