import type { Order as StoredOrder, OrderItem as StoredItem } from '@findeg/db/schema/orders';
import { moneyFromDecimal } from '@findeg/domain';
import type { Order } from '../../types';

export interface OrderCustomerSummary {
  firstName: string | null;
  lastName: string | null;
  email: string;
}

function amount(value: string | null): bigint {
  if (value === null) throw new TypeError('Missing canonical Order money snapshot');
  return moneyFromDecimal(value);
}

export function mapOrder(
  row: StoredOrder,
  items: StoredItem[],
  user?: OrderCustomerSummary | null,
): Order {
  return {
    id: row.id,
    orderReference: row.orderReference,
    userId: row.userId,
    guestEmail: row.guestEmail,
    status: row.status,
    paymentStatus: row.paymentStatus,
    subtotal: amount(row.subtotal),
    shippingCost: amount(row.shippingCost),
    discountTotal: amount(row.discountTotal),
    totalAmount: amount(row.totalAmount),
    currency: row.currency,
    paymentMethod: row.paymentMethod,
    shippingAddressSnapshot: row.shippingAddressSnapshot,
    trackingNumber: row.trackingNumber,
    adminNotes: row.adminNotes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    customerName:
      (user
        ? [user.firstName, user.lastName].filter(Boolean).join(' ').trim()
        : row.shippingAddressSnapshot?.fullName) || 'Guest',
    customerEmail: user?.email ?? row.guestEmail,
    items: items.map((item) => ({
      id: item.id,
      orderId: item.orderId,
      productId: item.productId,
      variantId: item.variantId,
      quantity: item.quantity,
      uomCode: null,
      unitPrice: amount(item.unitPrice),
      discountAmount: amount(item.discountAmount),
      lineTotal: amount(item.lineTotal),
      productNameSnapshot: item.productNameSnapshot,
      productSkuSnapshot: item.productSkuSnapshot,
      variantSkuSnapshot: item.variantSkuSnapshot,
      variantSnapshot: item.variantSnapshot,
      isSubstitute: item.isSubstitute ?? null,
    })),
  };
}
