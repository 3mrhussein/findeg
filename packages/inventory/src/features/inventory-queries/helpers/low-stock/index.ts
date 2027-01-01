import { and, gt, lte, sql } from 'drizzle-orm';
import { LOW_STOCK_MAX_UNITS } from '@findeg/domain';
import { resolveInventoryExecutor, type InventoryExecutor } from '../../../../helpers/database';
import { availableStockByVariant } from '../availability';

/** Counts variants with 1 to `LOW_STOCK_MAX_UNITS` available units summed over active warehouses. */
export async function getLowStockCountRaw(executor?: InventoryExecutor): Promise<number> {
  const exec = await resolveInventoryExecutor(executor);
  const availability = availableStockByVariant(exec);
  const rows = await exec
    .select({ count: sql<number>`count(*)::int` })
    .from(availability)
    .where(and(gt(availability.available, 0), lte(availability.available, LOW_STOCK_MAX_UNITS)));
  return rows.at(0)?.count ?? 0;
}
