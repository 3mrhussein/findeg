import type { OrderStatus, PaymentStatus } from '@findeg/domain';
import type { PartnerExecutor } from '../partner-queries';

type TranslationMap = { en?: string; ar?: string };

export interface AttributedOrderQueryFilter {
  readonly businessPartnerId: number;
  /** First calendar day, `YYYY-MM-DD` in `timeZone`, inclusive. */
  readonly from: string;
  /** Last calendar day, `YYYY-MM-DD` in `timeZone`, inclusive. */
  readonly to: string;
  readonly timeZone: string;
  /** Omitted: every order status. */
  readonly orderStatuses?: readonly OrderStatus[];
  /** Omitted: every payment status. */
  readonly paymentStatuses?: readonly PaymentStatus[];
}

export interface AttributedOrderRow {
  readonly id: number;
  readonly orderReference: string;
  readonly status: OrderStatus;
  readonly paymentStatus: PaymentStatus;
  /** When the Order was accepted. */
  readonly acceptedAt: Date;
  readonly schoolSupplyListId: number;
  readonly schoolSupplyListPublicCode: string;
  readonly grossPiasters: bigint;
  readonly discountPiasters: bigint;
  readonly chargedPiasters: bigint;
}

export interface AttributedOrderTotalsRow {
  readonly orderCount: number;
  readonly grossPiasters: bigint;
  readonly discountPiasters: bigint;
  readonly chargedPiasters: bigint;
}

export interface AttributedSalesRow {
  readonly listId: number | null;
  readonly listItemId: number | null;
  readonly variantId: number | null;
  readonly listTitle: TranslationMap | null;
  readonly listItemLabel: TranslationMap | null;
  readonly productName: TranslationMap | null;
  readonly variantLabel: TranslationMap | null;
  readonly productNameSnapshot: string | null;
  readonly variantLabelSnapshot: TranslationMap | null;
  readonly quantity: number;
  readonly chargedPiasters: bigint;
  readonly orderCount: number;
}

/**
 * Narrow read port for Attributed Order & monthly sales queries owned by `@findeg/orders`.
 * Temporarily defaults to a lazy import of `@findeg/db/queries/partner-sales` until #692
 * moves `partner-sales` into `@findeg/orders` and wires `L6 partners -> L5 orders`.
 */
export interface PartnerSalesReadPort {
  listAttributedOrders(
    executor: PartnerExecutor,
    filter: AttributedOrderQueryFilter,
  ): Promise<AttributedOrderRow[]>;
  getAttributedOrderTotals(
    executor: PartnerExecutor,
    filter: AttributedOrderQueryFilter,
  ): Promise<AttributedOrderTotalsRow>;
  getFirstAttributedOrderMonth(
    executor: PartnerExecutor,
    businessPartnerId: number,
    timeZone: string,
  ): Promise<string | null>;
  listAttributedSalesRows(
    executor: PartnerExecutor,
    filter: AttributedOrderQueryFilter,
  ): Promise<AttributedSalesRow[]>;
}
