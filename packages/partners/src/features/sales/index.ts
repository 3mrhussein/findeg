import type { PartnerDatabase } from '../partner-queries';
import { AttributedOrderService, type IAttributedOrderService } from '../attributed-orders/index';
import { PartnerReportService, type IPartnerReportService } from '../partner-report/index';
import { defaultPartnerSalesReadPort } from './helpers';
import type { PartnerSalesReadPort } from './types';

export interface PartnerSalesServices {
  attributedOrders: IAttributedOrderService;
  partnerReports: IPartnerReportService;
}

export interface PartnerSalesDependencies {
  /** Defaults to the application's shared database connection. */
  db?: PartnerDatabase;
  /** Defaults to the system clock. Tests pin it to place the current Cairo month. */
  now?: () => Date;
  /**
   * Read port for attributed order and monthly sales queries. Temporarily defaults to a lazy
   * `@findeg/db/queries/partner-sales` adapter until #692 moves them to `@findeg/orders`.
   */
  salesReadPort?: PartnerSalesReadPort;
}

export function createPartnerSalesServices(
  dependencies: PartnerSalesDependencies = {},
): PartnerSalesServices {
  const { db, now, salesReadPort = defaultPartnerSalesReadPort } = dependencies;
  const getDb = db
    ? () => Promise.resolve(db)
    : async () => (await import('@findeg/db/connection')).db;
  return {
    attributedOrders: new AttributedOrderService(getDb, salesReadPort),
    partnerReports: new PartnerReportService(getDb, now, salesReadPort),
  };
}

export { defaultPartnerSalesReadPort } from './helpers';
export type {
  AttributedOrderQueryFilter,
  AttributedOrderRow,
  AttributedOrderTotalsRow,
  AttributedSalesRow,
  PartnerSalesReadPort,
} from './types';
