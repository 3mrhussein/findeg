import type { NotifiedOrderStatus } from '@findeg/domain/types';

export type { NotifiedOrderStatus };

export interface OrderAcceptedPayload {
  orderId: number;
  amountDue: string;
  method: string;
}

export interface OrderStatusPayload {
  orderId: number;
  status: NotifiedOrderStatus;
}

export interface OrderConfirmedPayload {
  orderId: number;
}
