import { createOrderReads } from './features/order-reads';
import { createOrderStatistics } from './features/order-statistics';
import { createOrderNotes } from './features/order-notes';
import { createOrderConfirmation } from './features/order-confirmation';
import { createOrderStatusChanges } from './features/order-status-changes';
import { resolveOrderDatabase } from './helpers/database';
import type { OrderDatabase, Orders, OrdersDependencies } from './types';

/** Construction and injected operations never load the default connection. */
export function createOrders({
  db: suppliedDb,
  now = () => new Date(),
}: OrdersDependencies = {}): Orders {
  let pendingDb: Promise<OrderDatabase> | undefined;
  const context = {
    database: () =>
      suppliedDb ? Promise.resolve(suppliedDb) : (pendingDb ??= resolveOrderDatabase()),
    now,
  };
  return {
    ...createOrderReads(context),
    ...createOrderStatistics(context),
    ...createOrderConfirmation(context),
    ...createOrderStatusChanges(context),
    ...createOrderNotes(context),
  };
}
