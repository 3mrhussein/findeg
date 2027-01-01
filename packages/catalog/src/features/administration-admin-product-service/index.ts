import type { BeforeDeleteVariants } from '../../helpers/database';
import type { StockTotalsByVariantIdsPort } from '../catalog-queries';
import type { ID } from '@findeg/db/types';
import type { IAdminProductService } from '../administration-i-admin-product-service/types';
import type { IAuditLogService } from '../administration-i-audit-log-service/types';
import type { Product } from '../catalog-product/index';
import type { Locale } from '../../helpers/index';
import type {
  CreateProductWithVariantsInput,
  UpdateProductWithVariantsInput,
  ImageInput,
  CreateVariantInput,
} from '../catalog-variant-input/index';
import type { VariantDimension } from '../catalog-variant-dimension/index';
import {
  ProductListFilters,
  ProductListResult,
  ProductEditData,
} from '../administration-i-admin-product-service/types';
import { AdminProductReadService } from '../administration-admin-product-read-service/index';
import { AdminProductMutationService } from '../administration-admin-product-mutation-service/index';
import { AdminProductVariantService } from '../administration-admin-product-variant-service/index';

/**
 * Admin Product Service
 *
 * Orchestrates full product lifecycle for the admin dashboard:
 * - Product shell (SPU) creation/update/delete
 * - Variant generation from attribute dimensions
 * - Price management per variant
 * - SKU uniqueness validation
 * - Audit logging for all mutations
 *
 * Uses Catalog-owned query modules for all data access.
 */
export class AdminProductService implements IAdminProductService {
  private readService: AdminProductReadService;

  private mutationService: AdminProductMutationService;

  private variantService: AdminProductVariantService;

  /**
   * Creates an instance of AdminProductService.
   *
   * @param auditLogService - Optional service for tracking mutations.
   * @param beforeDeleteVariants - In-transaction cleanup hook invoked before deleting variants/products.
   * @param getStockTotalsByVariantIds - Optional batch stock lookup port supplied by L3+/app composition.
   */
  constructor(
    private auditLogService: IAuditLogService | undefined,
    beforeDeleteVariants: BeforeDeleteVariants,
    getStockTotalsByVariantIds?: StockTotalsByVariantIdsPort,
  ) {
    this.readService = new AdminProductReadService(getStockTotalsByVariantIds);
    this.mutationService = new AdminProductMutationService({
      auditLogService: this.auditLogService,
      beforeDeleteVariants,
    });
    this.variantService = new AdminProductVariantService(this.auditLogService);
  }

  // ─── Read ──────────────────────────────────────────────────────────────────

  /**
   * Retrieves all products for administrative listing with filters, sort, and pagination.
   */
  async getProductsList(filters: ProductListFilters): Promise<ProductListResult> {
    return this.readService.getProductsList(filters);
  }

  /**
   * Retrieves all products (legacy method - returns raw database rows cast to Product type)
   */
  async getAll(language?: Locale): Promise<Product[]> {
    const rows = await this.readService.getAll(language);
    // Cast raw DB rows to Product type for interface compatibility
    // In production, these would be mapped to domain entities
    return rows as unknown as Product[];
  }

  /**
   * Retrieves a single product by ID (legacy method - returns raw database row cast to Product type)
   */
  async getById(id: ID, language?: Locale): Promise<Product | null> {
    const row = await this.readService.getById(id, language);
    if (!row) return null;
    // Cast raw DB row to Product type for interface compatibility
    return row as unknown as Product;
  }

  /**
   *
   */
  async count(): Promise<number> {
    return this.readService.count();
  }

  // ─── Create Product ────────────────────────────────────────────────────────

  /**
   * Creates a product (SPU) shell with all its variants in a single DB transaction.
   */
  async createProduct(
    input: CreateProductWithVariantsInput,
    adminUserId?: number,
  ): Promise<{ productId: number }> {
    return this.mutationService.createProduct(input, adminUserId);
  }

  // ─── Update Product ────────────────────────────────────────────────────────

  /**
   *
   */
  async updateProduct(
    id: ID,
    input: UpdateProductWithVariantsInput,
    adminUserId?: number,
  ): Promise<void> {
    return this.mutationService.updateProduct(id, input, adminUserId);
  }

  /**
   * Duplicates an existing product and its variants.
   */
  async duplicateProduct(id: number, adminUserId?: number): Promise<{ newId: number }> {
    return this.mutationService.duplicateProduct(id, adminUserId);
  }

  // ─── Bulk Mutations ─────────────────────────────────────────────────────────

  /**
   * Activates multiple products at once.
   */
  async bulkActivate(ids: number[], adminUserId?: number): Promise<void> {
    return this.mutationService.bulkActivate(ids, adminUserId);
  }

  /**
   * Deactivates multiple products at once.
   */
  async bulkDeactivate(ids: number[], adminUserId?: number): Promise<void> {
    return this.mutationService.bulkDeactivate(ids, adminUserId);
  }

  /**
   * Deletes multiple products at once.
   */
  async bulkDelete(ids: number[], adminUserId?: number): Promise<void> {
    return this.mutationService.bulkDelete(ids, adminUserId);
  }

  // ─── Delete Product ────────────────────────────────────────────────────────

  /**
   *
   */
  async deleteProduct(id: ID, adminUserId?: number): Promise<void> {
    return this.mutationService.deleteProduct(id, adminUserId);
  }

  // ─── Deactivate Variant ────────────────────────────────────────────────────

  /**
   *
   */
  async deactivateVariant(variantId: number, adminUserId?: number): Promise<void> {
    return this.variantService.deactivateVariant(variantId, adminUserId);
  }

  // ─── Variant Generation ────────────────────────────────────────────────────

  /**
   *
   */
  async generateVariants(
    productId: number,
    dimensions: VariantDimension[],
    defaults: Partial<CreateVariantInput>,
    adminUserId?: number,
  ): Promise<number[]> {
    return this.variantService.generateVariants(productId, dimensions, defaults, adminUserId);
  }

  // ─── Rebuild Variant Keys ──────────────────────────────────────────────────

  /**
   *
   */
  async rebuildVariantKeys(productId: number, adminUserId?: number): Promise<void> {
    return this.variantService.rebuildVariantKeys(productId, adminUserId);
  }

  // ─── SKU Validation ────────────────────────────────────────────────────────

  /**
   *
   */
  async checkSkuAvailable(sku: string, excludeVariantId?: number): Promise<boolean> {
    return this.variantService.checkSkuAvailable(sku, excludeVariantId);
  }

  /**
   *
   */

  // ─── Image Management ──────────────────────────────────────────────────────

  /**
   *
   */
  async upsertVariantImages(
    variantId: number,
    images: ImageInput[],
    adminUserId?: number,
  ): Promise<void> {
    return this.variantService.upsertVariantImages(variantId, images, adminUserId);
  }
  /**
   * Retrieves full product data for the edit form.
   */
  async getProductForEdit(id: number): Promise<ProductEditData | null> {
    return this.readService.getProductForEdit(id);
  }
  /**
   * Checks if a slug is available (not used by another product).
   * Note: This checks the 'en' slug specifically as the primary handle.
   */
  async checkSlugAvailable(slug: string, excludeProductId?: number): Promise<boolean> {
    return this.variantService.checkSlugAvailable(slug, excludeProductId);
  }
}
