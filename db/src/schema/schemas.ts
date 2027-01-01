import { pgSchema } from 'drizzle-orm/pg-core';

/**
 * Database Schemas
 *
 * Centralizing schema definitions avoids circular dependencies
 * during Drizzle initialization.
 */

export const identitySchema = pgSchema('identity');
export const catalogSchema = pgSchema('catalog');
export const ordersSchema = pgSchema('orders');
export const pricingSchema = pgSchema('pricing');
export const paymentsSchema = pgSchema('payments');
export const inventorySchema = pgSchema('inventory');
export const partnersSchema = pgSchema('partners');
export const schoolListsSchema = pgSchema('school_lists');
export const platformSchema = pgSchema('platform');
