import {
  serial,
  integer,
  text,
  timestamp,
  varchar,
  boolean,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';
import { paymentsSchema } from '../schemas';
import { users } from '../identity/users';
import type { PaymentProvider } from '@findeg/db/types';

/**
 * Tokenized saved payment methods.
 */
export const paymentMethods = paymentsSchema.table(
  'payment_methods',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull(),
    provider: varchar('provider', { length: 40 }).$type<PaymentProvider>().notNull(),
    tokenReference: text('token_reference').notNull(),
    displayLabel: text('display_label'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_payment_methods_user_provider').on(table.userId, table.provider),
    index('idx_payment_methods_user_id').on(table.userId),
  ],
);

export const paymentMethodsRelations = relations(paymentMethods, ({ one }) => ({
  user: one(users, {
    fields: [paymentMethods.userId],
    references: [users.id],
  }),
}));

export type PaymentMethodRow = typeof paymentMethods.$inferSelect;
export type NewPaymentMethod = typeof paymentMethods.$inferInsert;
