import { and, count, desc, eq } from 'drizzle-orm';
import { notifications, type Notification as NotificationRow } from '@findeg/db/schema/platform';
import { resolveExecutor } from '../../helpers';
import type { PlatformExecutor } from '../../types';

export type { NotificationRow };

export interface CreateNotificationInput {
  readonly userId: number;
  readonly titleEn: string;
  readonly titleAr: string;
  readonly bodyEn?: string | null;
  readonly bodyAr?: string | null;
  readonly actionUrl?: string | null;
  readonly type: string;
  readonly isRead?: boolean;
  readonly createdAt?: Date;
}

/**
 * Inserts a notification record in `platform.notifications`.
 */
export async function create(
  data: CreateNotificationInput,
  executor?: PlatformExecutor,
): Promise<void> {
  const db = await resolveExecutor(executor);
  await db.insert(notifications).values(data);
}

/**
 * Marks a specific notification for a user as read.
 */
export async function markRead(
  id: number,
  userId: number,
  executor?: PlatformExecutor,
): Promise<void> {
  const db = await resolveExecutor(executor);
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(and(eq(notifications.id, id), eq(notifications.userId, userId)));
}

/**
 * Marks all unread notifications for a user as read.
 */
export async function markAllRead(userId: number, executor?: PlatformExecutor): Promise<void> {
  const db = await resolveExecutor(executor);
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));
}

/**
 * Returns the latest unread notifications for a user.
 */
export async function getUnread(
  userId: number,
  limit: number = 5,
  executor?: PlatformExecutor,
): Promise<NotificationRow[]> {
  const db = await resolveExecutor(executor);
  return db
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)))
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

/**
 * Returns paginated notifications for a user with optional unread-only filtering.
 */
export async function getAll(
  userId: number,
  page: number,
  perPage: number,
  unreadOnly?: boolean,
  executor?: PlatformExecutor,
): Promise<NotificationRow[]> {
  const db = await resolveExecutor(executor);
  const filters = [eq(notifications.userId, userId)];
  if (unreadOnly) {
    filters.push(eq(notifications.isRead, false));
  }

  return db
    .select()
    .from(notifications)
    .where(and(...filters))
    .orderBy(desc(notifications.createdAt))
    .limit(perPage)
    .offset((page - 1) * perPage);
}

/**
 * Returns the unread notification count for a user.
 */
export async function getUnreadCount(userId: number, executor?: PlatformExecutor): Promise<number> {
  const db = await resolveExecutor(executor);
  const rows = await db
    .select({ val: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));
  return rows.at(0)?.val ?? 0;
}
