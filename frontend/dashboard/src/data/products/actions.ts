/**
 * Product Actions (Dashboard Data Layer)
 *
 * Apps own cache invalidation - backend stays pure TypeScript.
 */
'use server';

import { updateTag } from 'next/cache';
import { createAdministrationServices } from '@/lib/administration';
import type {
  CreateProductWithVariantsInput,
  UpdateProductWithVariantsInput,
} from '@findeg/catalog';
import { PERMISSION_CODES } from '@findeg/identity/types';
import { requireStaffAction } from '@lib/auth-guard';
import { getErrorMessage } from '@lib/type-guards';

/**
 * Create a new product
 *
 * Invalidates: All product lists and search results
 */
export async function createProduct(input: CreateProductWithVariantsInput) {
  try {
    await requireStaffAction(PERMISSION_CODES.ADMIN_PRODUCTS_WRITE, 'create product');
    const { products } = createAdministrationServices();
    const result = await products.createProduct(input);

    // Invalidate product caches; the inventory list is built from products too.
    updateTag('products');
    updateTag('inventory');

    return { success: true, data: result };
  } catch (error: unknown) {
    console.error('[createProduct]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Update an existing product
 *
 * Invalidates: Product detail, product lists, search results
 */
export async function updateProduct(id: number, input: UpdateProductWithVariantsInput) {
  try {
    await requireStaffAction(PERMISSION_CODES.ADMIN_PRODUCTS_WRITE, 'update product');
    const { products } = createAdministrationServices();
    const result = await products.updateProduct(id, input);

    // The inventory list is built from products too.
    updateTag('products');
    updateTag('inventory');

    return { success: true, data: result };
  } catch (error: unknown) {
    console.error('[updateProduct]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Delete a product
 *
 * Invalidates: All product caches
 */
export async function deleteProduct(id: number) {
  try {
    await requireStaffAction(PERMISSION_CODES.ADMIN_PRODUCTS_WRITE, 'delete product');
    const { products } = createAdministrationServices();
    await products.deleteProduct(id);

    updateTag('products');
    updateTag('inventory');

    return { success: true };
  } catch (error: unknown) {
    console.error('[deleteProduct]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Bulk delete products atomically in a single transaction.
 * If any product/variant deletion is refused, nothing is deleted.
 *
 * Invalidates: All product and inventory caches
 */
export async function bulkDeleteProducts(ids: number[]) {
  try {
    await requireStaffAction(PERMISSION_CODES.ADMIN_PRODUCTS_WRITE, 'delete products');
    const { products } = createAdministrationServices();
    await products.bulkDelete(ids);

    updateTag('products');
    updateTag('inventory');

    return { success: true };
  } catch (error: unknown) {
    console.error('[bulkDeleteProducts]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Bulk import products
 *
 * Invalidates: All product caches
 */
export async function importProducts(_csvFile: File) {
  try {
    await requireStaffAction(PERMISSION_CODES.ADMIN_PRODUCTS_WRITE, 'import products');
    createAdministrationServices();
    // await products.importFromCSV(csvFile);

    updateTag('products');

    return { success: true };
  } catch (error: unknown) {
    console.error('[importProducts]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Toggle product active status
 */
export async function setProductStatus(id: number, isActive: boolean) {
  try {
    await requireStaffAction(PERMISSION_CODES.ADMIN_PRODUCTS_WRITE, 'update product status');
    const { products } = createAdministrationServices();
    const existingProduct = await products.getById(id);
    if (!existingProduct) return { success: false, error: 'Product not found' };

    await products.updateProduct(id, { isActive });
    updateTag('products');
    updateTag('inventory');
    return { success: true };
  } catch (error: unknown) {
    console.error('[setProductStatus]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Generate variants for a product
 */
export async function generateVariants(
  productId: number,
  dimensions: Parameters<
    ReturnType<typeof createAdministrationServices>['products']['generateVariants']
  >[1] = [],
  defaults: Parameters<
    ReturnType<typeof createAdministrationServices>['products']['generateVariants']
  >[2] = {},
) {
  try {
    await requireStaffAction(PERMISSION_CODES.ADMIN_PRODUCTS_WRITE, 'generate variants');
    const { products } = createAdministrationServices();
    await products.generateVariants(productId, dimensions, defaults);
    updateTag('products');
    updateTag('inventory');
    return { success: true };
  } catch (error: unknown) {
    console.error('[generateVariants]', error);
    return { success: false, error: getErrorMessage(error) };
  }
}

/**
 * Utility checks for availability
 */
export async function checkSkuAvailable(sku: string, excludeVariantId?: number) {
  try {
    await requireStaffAction(PERMISSION_CODES.ADMIN_PRODUCTS_READ, 'check sku available');
    const { products } = createAdministrationServices();
    const available = await products.checkSkuAvailable(sku, excludeVariantId);
    return { success: true, available };
  } catch (error: unknown) {
    return { success: false, error: getErrorMessage(error) };
  }
}

export async function checkSlugAvailable(slug: string, excludeProductId?: number) {
  try {
    await requireStaffAction(PERMISSION_CODES.ADMIN_PRODUCTS_READ, 'check slug available');
    const { products } = createAdministrationServices();
    const available = await products.checkSlugAvailable(slug, excludeProductId);
    return { success: true, available };
  } catch (error: unknown) {
    return { success: false, error: getErrorMessage(error) };
  }
}
