import { eq } from 'drizzle-orm';
import { listOffers, type ListOffer } from '@findeg/db/schema/pricing';
import type { PricingReadExecutor, PricingTransaction } from '../../helpers/database';

export type ListOfferRow = ListOffer;

export interface ListOfferTerms {
  basisPoints: number;
  startsAt: Date;
  endsAt: Date | null;
}

/**
 * Reads a list's offer; pass `lock: 'share'` inside Order Acceptance so it cannot change under the
 * Quote.
 */
export async function getListOffer(
  executor: PricingReadExecutor,
  listId: number,
  { lock }: { lock?: 'share' } = {},
): Promise<ListOfferRow | undefined> {
  const query = executor.select().from(listOffers).where(eq(listOffers.listId, listId));
  const rows = lock === 'share' ? await query.for('share') : await query;
  return rows.at(0);
}

/**
 * Creates or updates the offer for a school supply list inside the caller's transaction.
 */
export async function upsertListOffer(
  tx: PricingTransaction,
  listId: number,
  terms: ListOfferTerms,
  now: Date,
): Promise<ListOfferRow> {
  const rows = await tx
    .insert(listOffers)
    .values({ listId, ...terms, updatedAt: now })
    .onConflictDoUpdate({ target: listOffers.listId, set: { ...terms, updatedAt: now } })
    .returning();
  const row = rows.at(0);
  if (!row) {
    throw new Error(`Failed to upsert pricing.list_offers row for list ${String(listId)}`);
  }
  return row;
}

/**
 * Deletes a list's offer inside the caller's transaction.
 */
export async function deleteListOffer(tx: PricingTransaction, listId: number): Promise<void> {
  await tx.delete(listOffers).where(eq(listOffers.listId, listId));
}

/**
 * A replacement list starts with the offer of the list it replaces.
 */
export async function copyListOffer(
  tx: PricingTransaction,
  fromListId: number,
  toListId: number,
  now: Date,
): Promise<void> {
  const source = await getListOffer(tx, fromListId);
  if (!source) return;
  await upsertListOffer(
    tx,
    toListId,
    { basisPoints: source.basisPoints, startsAt: source.startsAt, endsAt: source.endsAt },
    now,
  );
}
