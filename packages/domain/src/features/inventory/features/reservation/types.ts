import * as constants from './constants';

/**
 * Where an Order's Stock Reservation stands. It is never stored: it follows from the Order
 * status (ADR-0024). It is `none` while `pending`, `held` from staff confirmation, `consumed`
 * on delivery (the units leave the warehouse), and `released` on cancellation after confirmation
 * (the units can be sold again).
 */
export type ReservationState = (typeof constants.RESERVATION_STATES)[number];

/** How a held reservation is settled: `consume` lowers on hand and reserved, `release` only reserved. */
export type ReservationSettlement = (typeof constants.RESERVATION_SETTLEMENTS)[number];
