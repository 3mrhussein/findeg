import {
  getAttributedOrderTotals,
  getFirstAttributedOrderMonth,
  listAttributedOrders,
  listAttributedSalesRows,
} from '@findeg/orders';
import type { PartnerExecutor, PartnerTransaction } from '../partner-queries';
import type {
  AttributedOrderQueryFilter,
  AttributedOrderRow,
  AttributedOrderTotalsRow,
  AttributedSalesRow,
  PartnerSalesReadPort,
} from './types';

export const defaultPartnerSalesReadPort: PartnerSalesReadPort = {
  listAttributedOrders(
    executor: PartnerExecutor,
    filter: AttributedOrderQueryFilter,
  ): Promise<AttributedOrderRow[]> {
    return listAttributedOrders(executor, filter);
  },
  getAttributedOrderTotals(
    executor: PartnerExecutor,
    filter: AttributedOrderQueryFilter,
  ): Promise<AttributedOrderTotalsRow> {
    return getAttributedOrderTotals(executor, filter);
  },
  getFirstAttributedOrderMonth(
    executor: PartnerExecutor,
    businessPartnerId: number,
    timeZone: string,
  ): Promise<string | null> {
    return getFirstAttributedOrderMonth(executor, businessPartnerId, timeZone);
  },
  listAttributedSalesRows(
    executor: PartnerExecutor,
    filter: AttributedOrderQueryFilter,
  ): Promise<AttributedSalesRow[]> {
    return listAttributedSalesRows(executor, filter);
  },
};

export type { PartnerTransaction };
