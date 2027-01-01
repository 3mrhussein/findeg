import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  availableStock,
  freeUnits,
  RESERVATION_SETTLEMENTS,
  type ReservationSettlement,
} from '@findeg/domain';
import {
  inventoryBalances,
  stockMovements,
  stockReservations,
  warehouses,
} from '@findeg/db/schema/inventory';
import {
  withInventoryTransaction,
  type InventoryExecutor,
  type InventoryQueryTransaction,
} from '../../../../helpers/database';
import { domainId, mapStockBalance } from '../../../../helpers/mapping';

export interface ReservationLine {
  variantId: number;
  quantity: number;
}

export interface ReservedStock {
  variantId: number;
  warehouseId: number;
  quantity: number;
}

export interface StockShortfall {
  variantId: number;
  requested: number;
  available: number;
}

/** Thrown when a reservation cannot be filled in full; nothing is written. */
export class InsufficientStockError extends Error {
  constructor(readonly shortfalls: StockShortfall[]) {
    super(
      `Insufficient stock: ${shortfalls
        .map(
          (s) =>
            `variant ${String(s.variantId)} requested ${String(s.requested)}, available ${String(s.available)}`,
        )
        .join('; ')}`,
    );
    this.name = 'InsufficientStockError';
  }
}

/** Thrown when an order's reservation was already settled the other way. */
export class StockReservationStateError extends Error {
  constructor(
    readonly orderId: number,
    readonly attempted: ReservationSettlement,
  ) {
    super(`Order ${String(orderId)} reservation was already settled; cannot ${attempted} it`);
    this.name = 'StockReservationStateError';
  }
}

function aggregate(lines: ReservationLine[]): ReservationLine[] {
  const totals = new Map<number, number>();
  for (const { variantId, quantity } of lines) {
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new RangeError(
        `Reservation quantity must be a positive integer, got ${String(quantity)}`,
      );
    }
    totals.set(variantId, (totals.get(variantId) ?? 0) + quantity);
  }
  return [...totals]
    .map(([variantId, quantity]) => ({ variantId, quantity }))
    .sort((a, b) => a.variantId - b.variantId);
}

/** Locks authoritative balances in deterministic variant → warehouse order. */
export async function lockOrderStock(variantIds: number[], tx: InventoryQueryTransaction) {
  return tx
    .select({
      variantId: inventoryBalances.variantId,
      warehouseId: inventoryBalances.warehouseId,
      onHand: inventoryBalances.onHand,
      reserved: inventoryBalances.reserved,
    })
    .from(inventoryBalances)
    .where(
      and(
        inArray(inventoryBalances.variantId, variantIds),
        inArray(
          inventoryBalances.warehouseId,
          tx.select({ id: warehouses.id }).from(warehouses).where(eq(warehouses.isActive, true)),
        ),
      ),
    )
    .orderBy(asc(inventoryBalances.variantId), asc(inventoryBalances.warehouseId))
    .for('update');
}

/** Persists the allocation decided by Domain under the caller's balance locks. */
export async function persistOrderStock(
  orderId: number,
  reservedLines: ReservedStock[],
  tx: InventoryQueryTransaction,
): Promise<void> {
  if (reservedLines.length === 0) return;
  await tx.insert(stockReservations).values(reservedLines.map((a) => ({ orderId, ...a })));
  for (const a of reservedLines) {
    await tx
      .update(inventoryBalances)
      .set({ reserved: sql`${inventoryBalances.reserved} + ${a.quantity}` })
      .where(
        and(
          eq(inventoryBalances.variantId, a.variantId),
          eq(inventoryBalances.warehouseId, a.warehouseId),
        ),
      );
  }
  await tx.insert(stockMovements).values(
    reservedLines.map((a) => ({
      variantId: a.variantId,
      warehouseId: a.warehouseId,
      movementType: 'reserve',
      quantity: a.quantity,
      referenceType: 'order',
      referenceId: String(orderId),
      notes: `Reservation for order ${String(orderId)}`,
    })),
  );
}

/**
 * Reserves `lines` for `orderId` greedily across active warehouses in warehouse order.
 */
export async function reserveOrderStock(
  orderId: number,
  lines: ReservationLine[],
  tx?: InventoryExecutor,
): Promise<ReservedStock[]> {
  const wanted = aggregate(lines);
  if (wanted.length === 0) return [];

  return withInventoryTransaction(tx, async (activeTx) => {
    const balances = await lockOrderStock(
      wanted.map((line) => line.variantId),
      activeTx,
    );
    const reservedLines: ReservedStock[] = [];
    const shortfalls: StockShortfall[] = [];
    for (const { variantId, quantity } of wanted) {
      let remaining = quantity;
      const variantBalances = balances.filter((balance) => balance.variantId === variantId);
      const available = availableStock(
        domainId<'ProductVariant'>(variantId),
        variantBalances.map(mapStockBalance),
        variantBalances.map((balance) => ({
          id: domainId<'Warehouse'>(balance.warehouseId),
          name: '',
          status: 'active',
        })),
      );
      for (const balance of variantBalances) {
        const free = freeUnits(balance);
        const take = Math.min(free, remaining);
        if (take > 0) {
          reservedLines.push({ variantId, warehouseId: balance.warehouseId, quantity: take });
          remaining -= take;
        }
      }
      if (remaining > 0) shortfalls.push({ variantId, requested: quantity, available });
    }
    if (shortfalls.length > 0) throw new InsufficientStockError(shortfalls);

    await persistOrderStock(orderId, reservedLines, activeTx);
    return reservedLines;
  });
}

async function settleOrderStock(
  orderId: number,
  settlement: ReservationSettlement,
  tx?: InventoryExecutor,
): Promise<boolean> {
  return withInventoryTransaction(tx, async (activeTx) => {
    const reservations = await activeTx
      .select({
        variantId: stockReservations.variantId,
        warehouseId: stockReservations.warehouseId,
        quantity: stockReservations.quantity,
      })
      .from(stockReservations)
      .where(eq(stockReservations.orderId, orderId))
      .orderBy(asc(stockReservations.variantId), asc(stockReservations.warehouseId));
    if (reservations.length === 0) return false;

    for (const r of reservations) {
      await activeTx
        .select({ id: inventoryBalances.id })
        .from(inventoryBalances)
        .where(
          and(
            eq(inventoryBalances.variantId, r.variantId),
            eq(inventoryBalances.warehouseId, r.warehouseId),
          ),
        )
        .for('update');
    }

    const settled = await activeTx
      .selectDistinct({ movementType: stockMovements.movementType })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.referenceType, 'order'),
          eq(stockMovements.referenceId, String(orderId)),
          inArray(stockMovements.movementType, RESERVATION_SETTLEMENTS),
        ),
      );
    if (settled.some((s) => s.movementType === settlement)) return false;
    if (settled.length > 0) {
      throw new StockReservationStateError(orderId, settlement);
    }

    for (const r of reservations) {
      await activeTx
        .update(inventoryBalances)
        .set(
          settlement === 'consume'
            ? {
                onHand: sql`${inventoryBalances.onHand} - ${r.quantity}`,
                reserved: sql`${inventoryBalances.reserved} - ${r.quantity}`,
              }
            : { reserved: sql`${inventoryBalances.reserved} - ${r.quantity}` },
        )
        .where(
          and(
            eq(inventoryBalances.variantId, r.variantId),
            eq(inventoryBalances.warehouseId, r.warehouseId),
          ),
        );
    }
    await activeTx.insert(stockMovements).values(
      reservations.map((r) => ({
        variantId: r.variantId,
        warehouseId: r.warehouseId,
        movementType: settlement,
        quantity: settlement === 'consume' ? -r.quantity : r.quantity,
        referenceType: 'order',
        referenceId: String(orderId),
        notes: `${settlement === 'consume' ? 'Consume' : 'Release'} reservation for order ${String(orderId)}`,
      })),
    );
    return true;
  });
}

/** Delivery: `on_hand -= n`, `reserved -= n` for each reserved line. Idempotent per order. */
export function consumeOrderStock(orderId: number, tx?: InventoryExecutor): Promise<boolean> {
  return settleOrderStock(orderId, 'consume', tx);
}

/** Cancellation: `reserved -= n` for each reserved line. Idempotent per order. */
export function releaseOrderStock(orderId: number, tx?: InventoryExecutor): Promise<boolean> {
  return settleOrderStock(orderId, 'release', tx);
}
