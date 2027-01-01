import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  allocateStock,
  InsufficientStockError as DomainInsufficientStockError,
  RESERVATION_SETTLEMENTS,
  type ReservationSettlement,
} from '@findeg/domain';
import { assertInvariant, err, ok, type Result } from '@findeg/domain-errors';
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

export type ReserveStockErrorCode = 'INVENTORY_INSUFFICIENT_STOCK';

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
    assertInvariant(
      Number.isInteger(quantity) && quantity > 0,
      `Reservation quantity must be a positive integer, got ${String(quantity)}`,
    );
    totals.set(variantId, (totals.get(variantId) ?? 0) + quantity);
  }
  return [...totals]
    .map(([variantId, quantity]) => ({ variantId, quantity }))
    .sort((a, b) => a.variantId - b.variantId);
}

/** Locks authoritative balances in deterministic variant → warehouse order. */
async function lockBalancesForUpdate(variantIds: number[], tx: InventoryQueryTransaction) {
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
async function persistReservation(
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
 * Reserves `lines` for `orderId` inside the caller's transaction (ADR-0024).
 * Locks active warehouse balances in variant → warehouse order (`FOR UPDATE`), delegates
 * allocation exclusively to domain `allocateStock`, writes nothing on shortage, and returns
 * `err('INVENTORY_INSUFFICIENT_STOCK', { shortfalls })` when any variant falls short.
 */
export async function reserve(
  tx: InventoryQueryTransaction,
  orderId: number,
  lines: ReservationLine[],
): Promise<Result<ReservedStock[], ReserveStockErrorCode>> {
  const wanted = aggregate(lines);
  if (wanted.length === 0) return ok([]);

  const existing = await tx
    .select({ id: stockReservations.id })
    .from(stockReservations)
    .where(eq(stockReservations.orderId, orderId))
    .limit(1);
  assertInvariant(
    existing.length === 0,
    `Stock reservations already exist for order ${String(orderId)}`,
  );

  const balances = await lockBalancesForUpdate(
    wanted.map((line) => line.variantId),
    tx,
  );
  const activeWarehouses = [...new Set(balances.map((balance) => balance.warehouseId))].map(
    (id) => ({
      id: domainId<'Warehouse'>(id),
      name: '',
      status: 'active' as const,
    }),
  );

  let allocated;
  try {
    allocated = allocateStock(
      wanted.map((line) => ({
        variantId: domainId<'ProductVariant'>(line.variantId),
        quantity: line.quantity,
      })),
      balances.map(mapStockBalance),
      activeWarehouses,
    );
  } catch (error) {
    if (error instanceof DomainInsufficientStockError) {
      const shortfalls: StockShortfall[] = error.shortfalls.map((s) => ({
        variantId: Number(s.variantId),
        requested: s.requested,
        available: s.available,
      }));
      return err('INVENTORY_INSUFFICIENT_STOCK', { shortfalls });
    }
    assertInvariant(false, error instanceof Error ? error.message : String(error));
  }

  const reservedLines: ReservedStock[] = allocated.map((allocation) => ({
    variantId: Number(allocation.variantId),
    warehouseId: Number(allocation.warehouseId),
    quantity: allocation.quantity,
  }));
  await persistReservation(orderId, reservedLines, tx);
  return ok(reservedLines);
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
