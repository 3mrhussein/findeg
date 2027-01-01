import { sql } from 'drizzle-orm';
import { LIST_OFFER_MIN_BASIS_POINTS, LIST_OFFER_MAX_BASIS_POINTS } from '@findeg/domain';
import { sqlLiteral } from '../sql-values';
import { check, integer, timestamp } from 'drizzle-orm/pg-core';
import { pricingSchema } from '../schemas';
import { schoolSupplyLists } from '../school-lists/school-supply-lists';

/**
 * A List Offer: a percentage discount on one School Supply List (ADR-0007).
 * One row per list; a list with no row has no offer. It sits outside the list's publish
 * freeze, so Staff can change it without republishing.
 */
export const listOffers = pricingSchema.table(
  'list_offers',
  {
    listId: integer('list_id')
      .primaryKey()
      .references(() => schoolSupplyLists.id, { onDelete: 'restrict' }),
    /** Discount in basis points, 0 to 10000 (100%). */
    basisPoints: integer('basis_points').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    /** Null means open-ended. */
    endsAt: timestamp('ends_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      'ck_list_offers_basis_points',
      sql`${table.basisPoints} between ${sqlLiteral(LIST_OFFER_MIN_BASIS_POINTS)} and ${sqlLiteral(LIST_OFFER_MAX_BASIS_POINTS)}`,
    ),
    check(
      'ck_list_offers_window',
      sql`${table.endsAt} is null or ${table.endsAt} > ${table.startsAt}`,
    ),
  ],
);

export type ListOffer = typeof listOffers.$inferSelect;
export type NewListOffer = typeof listOffers.$inferInsert;
