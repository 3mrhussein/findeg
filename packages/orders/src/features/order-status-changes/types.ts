export type UpdateTrackingErrorCode =
  | 'ORDERS_NOT_AUTHORIZED'
  | 'ORDERS_INVALID_ORDER_ID'
  | 'ORDERS_INVALID_TRACKING_NUMBER'
  | 'ORDERS_NOT_FOUND';

export interface UpdateTrackingResult {
  changed: boolean;
  trackingNumber: string | null;
}
