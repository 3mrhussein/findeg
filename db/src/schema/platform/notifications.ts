/**
 * Notifications Database Schema
 */

import { serial, text, timestamp, boolean, integer, index } from 'drizzle-orm/pg-core';
import { platformSchema } from '../schemas';

/**
 * Notifications Table
 */
export const notifications = platformSchema.table(
  'notifications',
  {
    id: serial('id').primaryKey(),
    /** Immutable recipient snapshot scalar — no outgoing FK from platform schema. */
    userId: integer('user_id').notNull(),

    /** Notification Titles */
    titleEn: text('title_en').notNull(),
    titleAr: text('title_ar').notNull(),

    /** Notification Content */
    bodyEn: text('body_en'),
    bodyAr: text('body_ar'),

    /** Target URL for notification action */
    actionUrl: text('action_url'),

    /** Type of notification (e.g., 'order_status', 'promo', 'system') */
    type: text('type').default('system').notNull(),

    isRead: boolean('is_read').default(false).notNull(),

    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('notifications_user_id_idx').on(table.userId)],
);

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;
