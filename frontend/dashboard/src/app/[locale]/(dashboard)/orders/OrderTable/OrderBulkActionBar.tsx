'use client';

import { useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { type Table } from '@tanstack/react-table';
import { type Order } from '@findeg/orders';
import { Button } from '@findeg/ui';
import { Check, Settings, Ban, X } from 'lucide-react';
import { toast } from '@hooks/use-toast';
import { useRouter } from '@i18n/navigation';
import { bulkConfirmOrdersAction, bulkUpdateOrderStatusAction } from '@data/orders/actions';
import type { OrderStatus } from '@findeg/domain/types';

type OrdersDetailTranslator = ReturnType<typeof useTranslations<'Administration.OrdersDetail'>>;

function formatBulkConfirmError(
  t: OrdersDetailTranslator,
  error?: {
    code: string;
    details?: Record<string, unknown>;
  },
): string {
  if (!error) return t('ActionFailed');
  if (error.code === 'INVENTORY_INSUFFICIENT_STOCK' && Array.isArray(error.details?.shortfalls)) {
    const shortfalls = error.details.shortfalls as Array<{
      variantId: number;
      requested: number;
      available: number;
    }>;
    const summary = shortfalls
      .map((s) =>
        t('ShortfallBulkItem', {
          variantId: s.variantId,
          requested: s.requested,
          available: s.available,
        }),
      )
      .join(', ');
    return t('InsufficientStockSummary', { summary });
  }
  if (error.code === 'ORDERS_INVALID_STATUS_TRANSITION') {
    return t('InvalidStatusTransition', {
      from: String(error.details?.from ?? ''),
      to: String(error.details?.to ?? ''),
    });
  }
  if (
    error.code === 'AUTH_FORBIDDEN' ||
    error.code === 'AUTH_UNAUTHENTICATED' ||
    error.code === 'ORDERS_NOT_AUTHORIZED'
  ) {
    return t('NotAuthorizedToChangeOrders');
  }
  return typeof error.details?.message === 'string' ? error.details.message : error.code;
}

interface OrderBulkActionBarProps {
  table: Table<Order>;
  selectedIds: number[];
  onClearSelection: () => void;
}

export function OrderBulkActionBar({ selectedIds, onClearSelection }: OrderBulkActionBarProps) {
  const t = useTranslations('Administration.OrdersDetail');
  const count = selectedIds.length;
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  if (count === 0) return null;

  const updateSelected = (status: OrderStatus) => {
    if (selectedIds.length === 0) return;

    startTransition(async () => {
      if (status === 'confirmed') {
        const result = await bulkConfirmOrdersAction({ orderIds: selectedIds });
        if (!result.ok) {
          toast({
            title: t('UpdateFailed'),
            description: formatBulkConfirmError(t, result.error),
            variant: 'destructive',
          });
          return;
        }
        const { succeededCount, failedCount, results } = result.data;
        if (succeededCount > 0) {
          onClearSelection();
          router.refresh();
        }
        if (failedCount > 0) {
          const failureSummary = results
            .filter((entry) => !entry.ok)
            .map((entry) => `${entry.orderReference}: ${formatBulkConfirmError(t, entry.error)}`)
            .join('; ');
          toast({
            title: t('UpdateFailed'),
            description:
              succeededCount > 0
                ? t('BulkPartial', { count: succeededCount, error: failureSummary })
                : failureSummary || t('UpdateFailed'),
            variant: 'destructive',
          });
          return;
        }
        toast({
          title: t('OrdersUpdated'),
          description: t('BulkUpdated', { count: succeededCount }),
        });
        return;
      }

      const result = await bulkUpdateOrderStatusAction(selectedIds, status);
      const updatedCount = 'updatedCount' in result ? (result.updatedCount ?? 0) : 0;
      if (updatedCount > 0) {
        onClearSelection();
        router.refresh();
      }
      if (!result.success) {
        toast({
          title: t('UpdateFailed'),
          description:
            updatedCount > 0
              ? t('BulkPartial', { count: updatedCount, error: result.error ?? '' })
              : result.error || t('UpdateFailed'),
          variant: 'destructive',
        });
        return;
      }
      toast({
        title: t('OrdersUpdated'),
        description: t('BulkUpdated', { count: updatedCount }),
      });
    });
  };

  const handleConfirmSelected = () => updateSelected('confirmed');

  const handleMarkProcessing = () => updateSelected('processing');

  const handleCancelSelected = () => {
    if (!window.confirm(t('ConfirmBulkCancel'))) return;
    updateSelected('cancelled');
  };

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-foreground text-background shadow-xl rounded-full px-6 py-3 flex items-center space-x-6 animate-in slide-in-from-bottom-5">
      <div className="flex items-center space-x-2">
        <span className="bg-background text-foreground rounded-full w-6 h-6 flex items-center justify-center text-xs font-bold">
          {count}
        </span>
        <span className="text-sm font-medium">{t('Selected')}</span>
      </div>

      <div className="h-5 w-px bg-background/20" />

      <div className="flex items-center space-x-2">
        <Button
          variant="ghost"
          size="sm"
          className="text-background hover:text-background hover:bg-background/20 h-8"
          disabled={isPending}
          data-testid="bulk-confirm-button"
          onClick={handleConfirmSelected}
        >
          <Check className="mr-2 h-4 w-4" />
          {t('ConfirmSelected')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-background hover:text-background hover:bg-background/20 h-8"
          disabled={isPending}
          data-testid="bulk-process-button"
          onClick={handleMarkProcessing}
        >
          <Settings className="mr-2 h-4 w-4" />
          {t('MarkProcessing')}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="text-background hover:text-background hover:bg-background/20 h-8 text-rose-300 hover:text-rose-200"
          disabled={isPending}
          data-testid="bulk-cancel-button"
          onClick={handleCancelSelected}
        >
          <Ban className="mr-2 h-4 w-4" />
          {t('CancelSelected')}
        </Button>
      </div>

      <div className="h-5 w-px bg-background/20" />

      <Button
        variant="ghost"
        size="icon"
        className="text-background hover:text-background hover:bg-background/20 h-8 w-8 rounded-full"
        onClick={onClearSelection}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
