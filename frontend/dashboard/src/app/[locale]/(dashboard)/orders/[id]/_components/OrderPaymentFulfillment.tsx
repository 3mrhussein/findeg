'use client';
import { ORDER_STATUSES } from '@findeg/domain';

import { useTransition, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle } from '@findeg/ui';
import { CreditCard, Truck, CheckCircle2, AlertCircle } from 'lucide-react';
import { Badge } from '@findeg/ui';
import { Button } from '@findeg/ui';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@findeg/ui';
import { Input } from '@findeg/ui';
import { Label } from '@findeg/ui';
import {
  confirmStatusUpdate,
  getAllowedOrderStatusTransitions,
  getAllowedPaymentStatusTransitions,
} from '@lib/order-presentation';
import {
  confirmOrderAction,
  updateOrderStatusAction as adminUpdateOrderStatusAction,
  updateOrderPaymentStatusAction,
  updateOrderTrackingAction,
} from '@data/orders/actions';

import { useRouter } from '@i18n/navigation';
import { useToast } from '@hooks/use-toast';

import type { OrderStatus, PaymentStatus } from '@findeg/domain/types';

interface StockShortfall {
  variantId: number;
  requested: number;
  available: number;
}

type OrdersDetailTranslator = ReturnType<typeof useTranslations<'Administration.OrdersDetail'>>;

function formatShortfalls(
  t: OrdersDetailTranslator,
  shortfalls: readonly StockShortfall[],
  items: import('@findeg/orders').Order['items'] | undefined,
): string {
  return shortfalls
    .map((s) => {
      const label = items?.find((item) => item.variantId === s.variantId)?.productNameSnapshot;
      const name = label || t('VariantFallback', { variantId: s.variantId });
      return t('ShortfallDetailItem', {
        name,
        requested: s.requested,
        available: s.available,
      });
    })
    .join('; ');
}

function formatConfirmError(
  t: OrdersDetailTranslator,
  error: { code: string; details?: Record<string, unknown> },
  items: import('@findeg/orders').Order['items'] | undefined,
): { message: string; shortfalls: StockShortfall[] } {
  if (
    error.code === 'AUTH_FORBIDDEN' ||
    error.code === 'AUTH_UNAUTHENTICATED' ||
    error.code === 'ORDERS_NOT_AUTHORIZED'
  ) {
    return { message: t('NotAuthorizedToChangeOrders'), shortfalls: [] };
  }
  if (error.code === 'ORDERS_INVALID_STATUS_TRANSITION') {
    const from = String(error.details?.from ?? '');
    const to = String(error.details?.to ?? '');
    return { message: t('InvalidStatusTransition', { from, to }), shortfalls: [] };
  }
  if (error.code === 'INVENTORY_INSUFFICIENT_STOCK' && Array.isArray(error.details?.shortfalls)) {
    const shortfalls = error.details.shortfalls as StockShortfall[];
    return {
      message: t('InsufficientStockDetail', { summary: formatShortfalls(t, shortfalls, items) }),
      shortfalls,
    };
  }
  return { message: error.code, shortfalls: [] };
}

interface OrderPaymentFulfillmentProps {
  order: import('@findeg/orders').Order;
}

const statusLabels = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  processing: 'Processing',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
} satisfies Record<OrderStatus, string>;
const STATUS_FLOW = ORDER_STATUSES.filter((status) => status !== 'refunded').map((value) => ({
  value,
  label: statusLabels[value],
}));

/**
 *
 */
export function OrderPaymentFulfillment({ order }: OrderPaymentFulfillmentProps) {
  const t = useTranslations('Administration.OrdersDetail');
  const ts = useTranslations('Administration.Shared.StatusBadge');
  const [isPending, startTransition] = useTransition();
  const { toast } = useToast();
  const router = useRouter();
  const [trackingNumber, setTrackingNumber] = useState(order.trackingNumber || '');
  const [confirmShortfalls, setConfirmShortfalls] = useState<StockShortfall[]>([]);
  const allowedTargets = getAllowedOrderStatusTransitions(order.status);
  const paymentTargets = getAllowedPaymentStatusTransitions(order);
  // A delivered Order's only next status is refunded, which the header's refund action owns.
  const hasSelectableTarget = STATUS_FLOW.some((s) => allowedTargets.includes(s.value));

  /**
   * Runs one order write and reports the outcome. A rejected request (network failure,
   * server error) is shown as a failed update rather than escaping as an unhandled rejection.
   */
  const runUpdate = (
    write: () => Promise<{ success: boolean; error?: string; shortfalls?: StockShortfall[] }>,
    successTitle: string,
  ) => {
    startTransition(async () => {
      try {
        const result = await write();
        if (result.success) {
          setConfirmShortfalls([]);
          toast({ title: successTitle });
          // The page is rendered from the database on demand; re-render it with the new state.
          router.refresh();
        } else {
          setConfirmShortfalls(result.shortfalls ?? []);
          toast({ title: t('UpdateFailed'), description: result.error, variant: 'destructive' });
        }
      } catch {
        toast({
          title: t('UpdateFailed'),
          description: t('RequestFailed'),
          variant: 'destructive',
        });
      }
    });
  };

  const handleStatusChange = (newStatus: string) => {
    if (newStatus === 'confirmed') {
      runUpdate(async () => {
        const result = await confirmOrderAction({ orderId: Number(order.id) });
        if (!result.ok) {
          const formatted = formatConfirmError(t, result.error, order.items);
          return {
            success: false,
            error: formatted.message,
            shortfalls: formatted.shortfalls,
          };
        }
        return { success: true };
      }, t('StatusUpdated'));
      return;
    }
    if (newStatus === 'shipped' && !trackingNumber.trim()) {
      toast({
        title: t('UpdateFailed'),
        description: t('TrackingRequired'),
        variant: 'destructive',
      });
      return;
    }
    const update = confirmStatusUpdate(order.status, newStatus as OrderStatus, {
      parcelBack: t('ConfirmParcelBack'),
      cancel: t('ConfirmCancel'),
    });
    if (!update) return;
    runUpdate(
      () =>
        adminUpdateOrderStatusAction(Number(order.id), {
          ...update,
          trackingNumber: trackingNumber.trim() || undefined,
        }),
      t('StatusUpdated'),
    );
  };

  const handleUpdateTracking = () =>
    runUpdate(async () => {
      const trimmed = trackingNumber.trim();
      if (!trimmed) {
        return { success: false, error: t('TrackingRequired') };
      }
      const result = await updateOrderTrackingAction({
        orderId: Number(order.id),
        trackingNumber: trimmed,
      });
      if (!result.ok) {
        return { success: false, error: formatConfirmError(t, result.error, order.items).message };
      }
      return { success: true };
    }, t('TrackingUpdated'));

  const handlePaymentChange = (paymentStatus: PaymentStatus) =>
    runUpdate(
      () => updateOrderPaymentStatusAction(Number(order.id), paymentStatus),
      t('PaymentUpdated'),
    );

  return (
    <Card className="shadow-sm">
      <CardHeader className="pb-3 flex flex-row items-center space-y-0 gap-2">
        <CreditCard className="w-4 h-4 text-primary" />
        <CardTitle className="text-sm font-bold uppercase tracking-wider">
          {t('PaymentAndStatus')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* Payment Status */}
        <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
          <div className="flex flex-col">
            <span className="text-xs text-muted-foreground uppercase tracking-tight">
              {t('PaymentStatus')}
            </span>
            <span className="font-semibold capitalize">
              {ts(order.paymentStatus.charAt(0).toUpperCase() + order.paymentStatus.slice(1))}
            </span>
          </div>
          <Badge
            data-testid="order-payment-badge"
            variant={order.paymentStatus === 'paid' ? 'default' : 'secondary'}
          >
            {order.paymentStatus === 'paid' ? (
              <CheckCircle2 className="w-3 h-3 mr-1" />
            ) : (
              <AlertCircle className="w-3 h-3 mr-1" />
            )}
            {ts(order.paymentStatus.charAt(0).toUpperCase() + order.paymentStatus.slice(1))}
          </Badge>
        </div>

        {paymentTargets.length > 0 && (
          <div className="flex gap-2" data-testid="order-payment-actions">
            {paymentTargets.map((target) => (
              <Button
                key={target}
                size="sm"
                variant="outline"
                disabled={isPending}
                onClick={() => handlePaymentChange(target)}
              >
                {t('MarkPayment', { status: ts(target.charAt(0).toUpperCase() + target.slice(1)) })}
              </Button>
            ))}
          </div>
        )}

        {/* Change Logistical Status */}
        <div className="space-y-2">
          <Label className="text-xs uppercase text-muted-foreground">{t('LogisticalStatus')}</Label>
          <Select
            disabled={isPending || !hasSelectableTarget}
            onValueChange={handleStatusChange}
            // Controlled by the persisted status: a rejected update snaps back, a refresh follows.
            value={order.status}
          >
            <SelectTrigger className="w-full" data-testid="order-status-select">
              <SelectValue placeholder={t('SelectStatus')} />
            </SelectTrigger>
            <SelectContent>
              {STATUS_FLOW.map((s) => (
                <SelectItem
                  key={s.value}
                  value={s.value}
                  disabled={s.value !== order.status && !allowedTargets.includes(s.value)}
                >
                  {ts(s.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {order.status === 'shipped' && (
            <p className="text-xs text-muted-foreground">{t('ShippedCancelHint')}</p>
          )}
          {confirmShortfalls.length > 0 && (
            <div
              role="alert"
              data-testid="order-confirm-shortfalls"
              className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive space-y-1"
            >
              <p className="font-semibold">{t('InsufficientStockTitle')}</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {confirmShortfalls.map((shortfall) => {
                  const name =
                    order.items?.find((item) => item.variantId === shortfall.variantId)
                      ?.productNameSnapshot ||
                    t('VariantFallback', { variantId: shortfall.variantId });
                  return (
                    <li key={shortfall.variantId}>
                      {t('ShortfallDetailItem', {
                        name,
                        requested: shortfall.requested,
                        available: shortfall.available,
                      })}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* Tracking Number */}
        <div className="space-y-3 pt-2 border-t text-sm">
          <div className="flex items-center gap-2 mb-2">
            <Truck className="w-4 h-4 text-muted-foreground" />
            <span className="font-medium">{t('FulfillmentTracking')}</span>
          </div>
          <div className="flex gap-2">
            <Input
              placeholder={t('TrackingPlaceholder')}
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              disabled={isPending}
              data-testid="order-tracking-input"
              className="h-9"
            />
            <Button
              size="sm"
              onClick={handleUpdateTracking}
              disabled={isPending || !trackingNumber || trackingNumber === order.trackingNumber}
              data-testid="order-tracking-update-button"
              className="h-9"
            >
              {t('Update')}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
