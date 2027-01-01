import { pgSchema } from 'drizzle-orm/pg-core';

/**
 * Database Schemas
 *
 * Centralizing schema definitions avoids circular dependencies
 * during Drizzle initialization.
 */

export const platformSchema = pgSchema('platform');
export const identitySchema = pgSchema('identity');
export const catalogSchema = pgSchema('catalog');
export const partnersSchema = pgSchema('partners');
export const schoolListsSchema = pgSchema('school_lists');
export const pricingSchema = pgSchema('pricing');
export const ordersSchema = pgSchema('orders');
export const inventorySchema = pgSchema('inventory');
export const paymentsSchema = pgSchema('payments');
