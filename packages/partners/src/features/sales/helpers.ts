import type { PartnerExecutor, PartnerTransaction } from '../partner-queries';
import type {
  AttributedOrderQueryFilter,
  AttributedOrderRow,
  AttributedOrderTotalsRow,
  AttributedSalesRow,
  PartnerSalesReadPort,
} from './types';

/**
 * Temporary lazy adapter until #692 moves `partner-sales` into `@findeg/orders` and wires
 * `L6 partners -> L5 orders` directly.
 */
let legacyPartnerSalesPromise:
  Promise<typeof import('@findeg/db/queries/partner-sales')> | undefined;

async function loadLegacyPartnerSales() {
  legacyPartnerSalesPromise ??= import('@findeg/db/queries/partner-sales');
  return legacyPartnerSalesPromise;
}

export const defaultPartnerSalesReadPort: PartnerSalesReadPort = {
  async listAttributedOrders(
    executor: PartnerExecutor,
    filter: AttributedOrderQueryFilter,
  ): Promise<AttributedOrderRow[]> {
    const queries = await loadLegacyPartnerSales();
    return queries.listAttributedOrders(
      executor as unknown as Parameters<typeof queries.listAttributedOrders>[0],
      filter,
    );
  },
  async getAttributedOrderTotals(
    executor: PartnerExecutor,
    filter: AttributedOrderQueryFilter,
  ): Promise<AttributedOrderTotalsRow> {
    const queries = await loadLegacyPartnerSales();
    return queries.getAttributedOrderTotals(
      executor as unknown as Parameters<typeof queries.getAttributedOrderTotals>[0],
      filter,
    );
  },
  async getFirstAttributedOrderMonth(
    executor: PartnerExecutor,
    businessPartnerId: number,
    timeZone: string,
  ): Promise<string | null> {
    const queries = await loadLegacyPartnerSales();
    return queries.getFirstAttributedOrderMonth(
      executor as unknown as Parameters<typeof queries.getFirstAttributedOrderMonth>[0],
      businessPartnerId,
      timeZone,
    );
  },
  async listAttributedSalesRows(
    executor: PartnerExecutor,
    filter: AttributedOrderQueryFilter,
  ): Promise<AttributedSalesRow[]> {
    const queries = await loadLegacyPartnerSales();
    return queries.listAttributedSalesRows(
      executor as unknown as Parameters<typeof queries.listAttributedSalesRows>[0],
      filter,
    );
  },
};

export type { PartnerTransaction };
