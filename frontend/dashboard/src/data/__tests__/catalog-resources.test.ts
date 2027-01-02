import { beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok } from '@findeg/domain-errors';
import { PERMISSION_CODES } from '@findeg/identity';

const { getSession, updateTag, revalidatePath, catalogMocks, inventoryMocks } = vi.hoisted(() => ({
  getSession: vi.fn(),
  updateTag: vi.fn(),
  revalidatePath: vi.fn(),
  catalogMocks: {
    checkCategorySlugAvailable: vi.fn(),
    checkBrandSlugAvailable: vi.fn(),
    checkTagSlugAvailable: vi.fn(),
    checkCollectionSlugAvailable: vi.fn(),
    createCategory: vi.fn(),
    deleteCategory: vi.fn(),
    toggleTagStatus: vi.fn(),
    deleteTag: vi.fn(),
    getAdminCollections: vi.fn(),
    getAdminCollectionById: vi.fn(),
    createCollection: vi.fn(),
    updateCollection: vi.fn(),
    deleteCollection: vi.fn(),
    deleteBrand: vi.fn(),
    getAdminProductForEdit: vi.fn(),
    bulkDeleteProducts: vi.fn(),
  },
  inventoryMocks: {
    getVariantIdsWithStockHistory: vi.fn(),
    deleteUnusedVariantBalances: vi.fn(),
  },
}));

vi.mock('@lib/session', () => ({ getSession }));
vi.mock('next/cache', () => ({
  updateTag,
  revalidatePath,
}));
vi.mock('next/navigation', () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
  unstable_rethrow: vi.fn(),
}));
vi.mock('@findeg/inventory', () => inventoryMocks);
vi.mock('@findeg/catalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@findeg/catalog')>();
  return {
    ...actual,
    ...catalogMocks,
  };
});

import {
  checkCategorySlugAvailableAction,
  createCategoryAction,
  deleteCategoryAction,
} from '../categories/actions';
import { checkBrandSlugAvailableAction, deleteBrandAction } from '../brands/actions';
import {
  checkTagSlugAvailableAction,
  deleteTagAction,
  toggleTagStatusAction,
} from '../tags/actions';
import {
  checkCollectionSlugAvailableAction,
  createCollectionAction,
  deleteCollectionAction,
  updateCollectionAction,
} from '../collections/actions';
import { getCollectionById, getCollections } from '../collections/queries';
import { bulkDeleteAction } from '../products/actions';

const staffSession = {
  userId: 42,
  user: { id: 42, email: 'staff@example.com', firstName: 'Staff', lastName: 'Member' },
  portalRole: 'staff',
  permissionCodes: [
    PERMISSION_CODES.ADMIN_CATEGORIES_READ,
    PERMISSION_CODES.ADMIN_CATEGORIES_WRITE,
    PERMISSION_CODES.ADMIN_BRANDS_READ,
    PERMISSION_CODES.ADMIN_BRANDS_WRITE,
    PERMISSION_CODES.ADMIN_TAGS_READ,
    PERMISSION_CODES.ADMIN_TAGS_WRITE,
    PERMISSION_CODES.ADMIN_COLLECTIONS_READ,
    PERMISSION_CODES.ADMIN_COLLECTIONS_WRITE,
    PERMISSION_CODES.ADMIN_PRODUCTS_READ,
    PERMISSION_CODES.ADMIN_PRODUCTS_WRITE,
  ],
  activeRoleIds: [],
};

describe('Catalog Resources, Slug Checks, and defineAction Guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue(staffSession);
  });

  describe('defineAction auth & validation contracts', () => {
    it('returns AUTH_UNAUTHENTICATED when session is missing', async () => {
      getSession.mockResolvedValueOnce(null);
      const res = await deleteBrandAction({ id: 5 });
      expect(res).toEqual({ ok: false, error: { code: 'AUTH_UNAUTHENTICATED' } });
      expect(catalogMocks.deleteBrand).not.toHaveBeenCalled();
    });

    it('returns AUTH_FORBIDDEN when permission is missing', async () => {
      getSession.mockResolvedValueOnce({
        ...staffSession,
        permissionCodes: [PERMISSION_CODES.ADMIN_BRANDS_READ],
      });
      const res = await deleteBrandAction({ id: 5 });
      expect(res).toEqual({ ok: false, error: { code: 'AUTH_FORBIDDEN' } });
      expect(catalogMocks.deleteBrand).not.toHaveBeenCalled();
    });

    it('returns VALIDATION_INVALID_INPUT when payload fails Zod schema', async () => {
      const res = await deleteBrandAction({ id: -1 });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('VALIDATION_INVALID_INPUT');
      expect(catalogMocks.deleteBrand).not.toHaveBeenCalled();
    });
  });

  describe('Slug Availability Checks', () => {
    it('checks category, brand, tag, and collection slug availability', async () => {
      catalogMocks.checkCategorySlugAvailable
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      expect(await checkCategorySlugAvailableAction({ slug: 'new-cat' })).toEqual({
        ok: true,
        data: { available: true },
      });
      expect(await checkCategorySlugAvailableAction({ slug: 'old-cat', excludeId: 5 })).toEqual({
        ok: true,
        data: { available: false },
      });

      catalogMocks.checkBrandSlugAvailable.mockResolvedValueOnce(true);
      expect(await checkBrandSlugAvailableAction({ slug: 'new-brand' })).toEqual({
        ok: true,
        data: { available: true },
      });

      catalogMocks.checkTagSlugAvailable.mockResolvedValueOnce(false);
      expect(await checkTagSlugAvailableAction({ slug: 'winter', excludeId: 2 })).toEqual({
        ok: true,
        data: { available: false },
      });

      catalogMocks.checkCollectionSlugAvailable.mockResolvedValueOnce(true);
      expect(await checkCollectionSlugAvailableAction({ slug: 'bts' })).toEqual({
        ok: true,
        data: { available: true },
      });
    });
  });

  describe('Immediate Refresh & Mutation Invalidation', () => {
    it('category mutations invalidate cache immediately', async () => {
      catalogMocks.createCategory.mockResolvedValueOnce(ok({ id: 10 }));
      const created = await createCategoryAction({
        slug: 'pens',
        sortOrder: 1,
        isActive: true,
        translations: [{ language: 'en', name: 'Pens' }],
      });
      expect(created.ok).toBe(true);
      expect(updateTag).toHaveBeenCalledWith('categories');
      expect(revalidatePath).toHaveBeenCalledWith('/categories');

      catalogMocks.deleteCategory.mockResolvedValueOnce(ok({ categoryId: 10 }));
      const deleted = await deleteCategoryAction({ id: 10 });
      expect(deleted.ok).toBe(true);
      expect(updateTag).toHaveBeenCalledWith('categories');
    });

    it('tag mutations invalidate cache immediately', async () => {
      catalogMocks.toggleTagStatus.mockResolvedValueOnce(ok({ id: 1, isActive: false }));
      const toggleRes = await toggleTagStatusAction({ id: 1 });
      expect(toggleRes.ok).toBe(true);
      expect(updateTag).toHaveBeenCalledWith('tags');

      catalogMocks.deleteTag.mockResolvedValueOnce(ok({ tagId: 1 }));
      const deleteRes = await deleteTagAction({ id: 1 });
      expect(deleteRes.ok).toBe(true);
      expect(updateTag).toHaveBeenCalledWith('tags');
    });
  });

  describe('Collections Queries and Mutations with Real Tags', () => {
    it('lists collections and gets collection by id with tags', async () => {
      const now = new Date('2027-01-01T00:00:00.000Z');
      catalogMocks.getAdminCollections.mockResolvedValueOnce([
        {
          id: 1,
          slug: 'featured',
          localizedTitle: { en: 'Featured', ar: 'مميز' },
          localizedSubtitle: null,
          heroImageUrl: null,
          sortOrder: 1,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ]);
      const list = await getCollections(true);
      expect(list[0]?.slug).toBe('featured');

      catalogMocks.getAdminCollectionById.mockResolvedValueOnce({
        id: 1,
        slug: 'featured',
        localizedTitle: { en: 'Featured', ar: 'مميز' },
        localizedSubtitle: null,
        heroImageUrl: null,
        sortOrder: 1,
        isActive: true,
        createdAt: now,
        updatedAt: now,
        tags: [
          {
            id: 10,
            group: 'audience',
            key: 'premium',
            slug: 'premium',
            icon: null,
            color: null,
            isActive: true,
            scope: 'catalog',
            createdAt: now,
            updatedAt: now,
          },
        ],
      });
      const detail = await getCollectionById(1);
      expect(detail?.tags).toHaveLength(1);
    });

    it('creates, updates, and deletes collections', async () => {
      catalogMocks.createCollection.mockResolvedValueOnce(ok({ id: 1, slug: 'deals' }));
      const createRes = await createCollectionAction({
        slug: 'deals',
        sortOrder: 1,
        isActive: true,
        tagIds: [10, 20],
        localizedTitle: { en: 'Deals' },
      });
      expect(createRes.ok).toBe(true);
      expect(updateTag).toHaveBeenCalledWith('collections');

      catalogMocks.updateCollection.mockResolvedValueOnce(ok({ id: 1, slug: 'deals-updated' }));
      const updateRes = await updateCollectionAction({
        id: 1,
        input: {
          slug: 'deals-updated',
          sortOrder: 2,
          isActive: true,
          tagIds: [30],
          localizedTitle: { en: 'Updated Deals' },
        },
      });
      expect(updateRes.ok).toBe(true);

      catalogMocks.deleteCollection.mockResolvedValueOnce(ok({ collectionId: 1 }));
      const delRes = await deleteCollectionAction({ id: 1 });
      expect(delRes.ok).toBe(true);
    });
  });

  describe('Brand & Product Guards', () => {
    it('deleteBrandAction propagates CATALOG_BRAND_IN_USE without invalidating cache', async () => {
      catalogMocks.deleteBrand.mockResolvedValueOnce(err('CATALOG_BRAND_IN_USE', { brandId: 5 }));
      const res = await deleteBrandAction({ id: 5 });
      expect(res).toEqual({
        ok: false,
        error: { code: 'CATALOG_BRAND_IN_USE', details: { brandId: 5 } },
      });
      expect(updateTag).not.toHaveBeenCalledWith('brands');
    });

    it('bulkDeleteAction passes inventory stock history into catalog bulkDeleteProducts', async () => {
      catalogMocks.getAdminProductForEdit.mockResolvedValueOnce({ variants: [{ id: 77 }] });
      inventoryMocks.getVariantIdsWithStockHistory.mockResolvedValueOnce(new Set([77]));
      catalogMocks.bulkDeleteProducts.mockResolvedValueOnce(
        err('CATALOG_HAS_STOCK_HISTORY', { variantIds: [77] }),
      );

      const res = await bulkDeleteAction({ ids: [10] });
      expect(res).toEqual({
        ok: false,
        error: { code: 'CATALOG_HAS_STOCK_HISTORY', details: { variantIds: [77] } },
      });
      expect(inventoryMocks.getVariantIdsWithStockHistory).toHaveBeenCalledWith([77]);
      expect(catalogMocks.bulkDeleteProducts).toHaveBeenCalledWith(
        { userId: 42 },
        [10],
        expect.objectContaining({
          variantIdsWithStockHistory: new Set([77]),
          beforeDeleteVariants: inventoryMocks.deleteUnusedVariantBalances,
        }),
      );
    });
  });
});
