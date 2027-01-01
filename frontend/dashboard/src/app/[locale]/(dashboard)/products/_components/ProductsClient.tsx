'use client';

import { useState, useTransition } from 'react';
import { useQueryStates, parseAsInteger, parseAsString, parseAsArrayOf } from 'nuqs';
import { useToast } from '@hooks/use-toast';
import { useTranslations } from 'next-intl';
import { ProductsFilterBar } from './ProductsFilterBar';
import { ProductsTable } from './ProductsTable';
import { ProductsPagination } from './ProductsPagination';
import { BulkActionsBar } from './BulkActionsBar';
import { bulkActivateAction, bulkDeactivateAction, bulkDeleteAction } from '@data/products/actions';
import type { ProductListFilters, ProductListResult } from '@findeg/catalog';

interface ProductsClientProps {
  initialData: ProductListResult;
  categories: import('@findeg/catalog').Category[];
  brands: import('@findeg/catalog').Brand[];
  initialFilters: ProductListFilters;
}

/**
 * Root Client Component for Products Catalog Workspace
 *
 * Handles:
 * - URL state management via nuqs
 * - Multi-selection and bulk actions
 * - Server action coordination with toasts
 * - Loading states during transitions
 */
export function ProductsClient({ initialData, categories, brands }: ProductsClientProps) {
  const t = useTranslations('Administration.Catalog.Products');
  const { toast } = useToast();
  const [isPending, startTransition] = useTransition();
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  const [filters, setFilters] = useQueryStates(
    {
      search: parseAsString.withDefault(''),
      categoryIds: parseAsArrayOf(parseAsInteger).withDefault([]),
      brandIds: parseAsArrayOf(parseAsInteger).withDefault([]),
      status: parseAsString.withDefault(''),
      completeness: parseAsString.withDefault(''),
      page: parseAsInteger.withDefault(1),
      pageSize: parseAsInteger.withDefault(20),
      sortBy: parseAsString.withDefault('updatedAt'),
      sortDir: parseAsString.withDefault('desc'),
    },
    {
      shallow: false, // Force server-side data fetching on filter change
    },
  );

  /**
   * Runs a bulk mutation and reports its real outcome. Products that failed stay selected
   * so they can be retried; the rest leave the selection.
   */
  const runBulk = (
    ids: number[],
    action: (input: {
      ids: number[];
    }) => Promise<
      | { ok: true; data: { count: number; productIds: number[] } }
      | { ok: false; error: { code: string; details?: Record<string, unknown> } }
    >,
    toasts: { pending: string; success: string; error: string },
  ) => {
    startTransition(async () => {
      toast({ title: t(toasts.pending) });
      const result = await action({ ids });
      if (result.ok) {
        toast({ title: t(toasts.success) });
        setSelectedIds((prev) => prev.filter((sid) => !ids.includes(sid)));
      } else {
        toast({ title: t(toasts.error), description: result.error.code, variant: 'destructive' });
      }
    });
  };

  const deleteToasts = {
    pending: 'Toasts.Deleting',
    success: 'Toasts.DeleteSuccess',
    error: 'Toasts.DeleteError',
  } as const;

  const handleDelete = (id: number) => {
    if (!confirm('Are you sure you want to delete this product? This cannot be undone.')) return;
    runBulk([id], bulkDeleteAction, deleteToasts);
  };

  const handleBulkActivate = (ids: number[]) =>
    runBulk(ids, bulkActivateAction, {
      pending: 'Toasts.Activating',
      success: 'Toasts.ActivateSuccess',
      error: 'Toasts.ActivateError',
    });

  const handleBulkDeactivate = (ids: number[]) =>
    runBulk(ids, bulkDeactivateAction, {
      pending: 'Toasts.Deactivating',
      success: 'Toasts.DeactivateSuccess',
      error: 'Toasts.DeactivateError',
    });

  const handleBulkDelete = (ids: number[]) => {
    if (!confirm(`Are you sure you want to delete ${ids.length} products?`)) return;
    runBulk(ids, bulkDeleteAction, deleteToasts);
  };

  return (
    <div
      className={isPending ? 'opacity-70 pointer-events-none transition-opacity duration-200' : ''}
    >
      <ProductsFilterBar
        filters={{
          search: filters.search,
          categoryIds: filters.categoryIds,
          brandIds: filters.brandIds,
          status: filters.status,
          completeness: filters.completeness,
        }}
        setFilters={setFilters}
        categories={categories}
        brands={brands}
      />

      <div className="mt-4">
        <ProductsTable
          products={initialData.products}
          total={initialData.total}
          selectedIds={selectedIds}
          onSelectChange={setSelectedIds}
          onDelete={handleDelete}
        />
      </div>

      <div className="mt-4">
        <ProductsPagination
          total={initialData.total}
          filters={{
            page: filters.page,
            pageSize: filters.pageSize,
          }}
          setFilters={setFilters}
        />
      </div>

      <BulkActionsBar
        selectedIds={selectedIds}
        onClear={() => setSelectedIds([])}
        onActivate={handleBulkActivate}
        onDeactivate={handleBulkDeactivate}
        onDelete={handleBulkDelete}
      />
    </div>
  );
}
