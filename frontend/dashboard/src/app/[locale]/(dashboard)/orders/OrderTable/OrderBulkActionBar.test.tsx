import enMessages from '../../../../../../messages/en.json';
import arMessages from '../../../../../../messages/ar.json';
import { NextIntlClientProvider } from 'next-intl';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Table } from '@tanstack/react-table';
import type { Order } from '@findeg/orders';

const { bulkConfirmOrdersAction, bulkUpdateOrderStatusAction, toast, refresh } = vi.hoisted(() => ({
  bulkConfirmOrdersAction: vi.fn(),
  bulkUpdateOrderStatusAction: vi.fn(),
  toast: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('@data/orders/actions', () => ({
  bulkConfirmOrdersAction,
  bulkUpdateOrderStatusAction,
}));
vi.mock('@hooks/use-toast', () => ({ toast }));
vi.mock('@i18n/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { OrderBulkActionBar } from './OrderBulkActionBar';

const fakeTable = {} as Table<Order>;

describe('OrderBulkActionBar localization', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders localized English shortfall and error summaries on bulk confirm failure', async () => {
    bulkConfirmOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: {
        succeededCount: 0,
        failedCount: 3,
        results: [
          {
            orderId: 1,
            orderReference: 'FE-000001',
            ok: false,
            error: {
              code: 'INVENTORY_INSUFFICIENT_STOCK',
              details: { shortfalls: [{ variantId: 9, requested: 4, available: 1 }] },
            },
          },
          {
            orderId: 2,
            orderReference: 'FE-000002',
            ok: false,
            error: {
              code: 'ORDERS_INVALID_STATUS_TRANSITION',
              details: { from: 'cancelled', to: 'confirmed' },
            },
          },
          {
            orderId: 3,
            orderReference: 'FE-000003',
            ok: false,
            error: { code: 'ORDERS_NOT_AUTHORIZED' },
          },
        ],
      },
    });

    render(
      <NextIntlClientProvider locale="en" messages={enMessages}>
        <OrderBulkActionBar table={fakeTable} selectedIds={[1, 2, 3]} onClearSelection={vi.fn()} />
      </NextIntlClientProvider>,
    );

    fireEvent.click(screen.getByTestId('bulk-confirm-button'));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Update failed',
          description:
            'FE-000001: Insufficient stock (variant #9: need 4, have 1); FE-000002: An Order cannot move from cancelled to confirmed; FE-000003: Not authorized to change orders',
          variant: 'destructive',
        }),
      ),
    );
  });

  it('renders localized Arabic shortfall summaries on bulk confirm failure', async () => {
    bulkConfirmOrdersAction.mockResolvedValueOnce({
      ok: true,
      data: {
        succeededCount: 0,
        failedCount: 1,
        results: [
          {
            orderId: 1,
            orderReference: 'FE-000001',
            ok: false,
            error: {
              code: 'INVENTORY_INSUFFICIENT_STOCK',
              details: { shortfalls: [{ variantId: 9, requested: 4, available: 1 }] },
            },
          },
        ],
      },
    });

    render(
      <NextIntlClientProvider locale="ar" messages={arMessages}>
        <OrderBulkActionBar table={fakeTable} selectedIds={[1]} onClearSelection={vi.fn()} />
      </NextIntlClientProvider>,
    );

    fireEvent.click(screen.getByTestId('bulk-confirm-button'));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'تعذر التحديث',
          description: 'FE-000001: المخزون غير كافٍ (المتغير #9: المطلوب 4، المتاح 1)',
          variant: 'destructive',
        }),
      ),
    );
  });
});
