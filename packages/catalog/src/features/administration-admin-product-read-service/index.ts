import type { ID } from '@findeg/db/types';
import type { Locale } from '../../helpers/index';
import {
  getAdminProductForEditRaw,
  getAdminProductsListRaw,
  getAllProducts,
  getProductById,
  countProducts,
  type ProductRow,
  type StockTotalsByVariantIdsPort,
} from '../catalog-queries';
import {
  mapAdminProductEditData,
  mapAdminProductListResult,
} from '../administration-admin-product.helpers/index';
import type {
  ProductEditData,
  ProductListFilters,
  ProductListResult,
} from '../administration-i-admin-product-service/types';

/**
 * Admin Product Read Service
 *
 * Handles all product read operations for the admin dashboard.
 * Uses Catalog-owned query modules and optional stock hydration ports.
 */
export class AdminProductReadService {
  constructor(private readonly getStockTotalsByVariantIds?: StockTotalsByVariantIdsPort) {}

  async getProductsList(filters: ProductListFilters): Promise<ProductListResult> {
    const result = await getAdminProductsListRaw(
      filters,
      undefined,
      this.getStockTotalsByVariantIds,
    );
    return mapAdminProductListResult(result);
  }

  /**
   * Get all products (legacy method - returns raw database rows)
   * @param _language - Ignored for query primitive compatibility
   */
  async getAll(_language?: Locale): Promise<ProductRow[]> {
    return getAllProducts();
  }

  /**
   * Get product by ID (legacy method - returns raw database row)
   * @param id - Product ID
   * @param _language - Ignored for query primitive compatibility
   */
  async getById(id: ID, _language?: Locale): Promise<ProductRow | null> {
    return getProductById(id);
  }

  /**
   * Count total products in the system
   */
  async count(): Promise<number> {
    return countProducts();
  }

  /**
   * Get product with full edit data including variants and tags
   */
  async getProductForEdit(id: number): Promise<ProductEditData | null> {
    const data = await getAdminProductForEditRaw(id);

    if (!data) return null;

    return mapAdminProductEditData(data);
  }
}
