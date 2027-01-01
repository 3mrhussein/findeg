/**
 * Public entry point for `@findeg/platform` (ADR-0022, ADR-0023).
 *
 * Uses explicit named exports only (no wildcard `export *`) and stays
 * connection-free on import: `@findeg/db/connection` is loaded lazily only when
 * callers omit an explicit database/transaction executor.
 */
import { listByEntity as listAuditByEntity, record as recordAudit } from './features/audit';
import { get as getFlag, list as listFlags, set as setFlag } from './features/flags';
import {
  create as createNotification,
  getAll as getAllNotifications,
  getUnread as getUnreadNotifications,
  getUnreadCount as getUnreadNotificationCount,
  markAllRead as markAllNotificationsRead,
  markRead as markNotificationRead,
} from './features/notifications';
import {
  claimPending as claimPendingOutbox,
  enqueue as enqueueOutbox,
  markFailed as markOutboxFailed,
  markProcessed as markOutboxProcessed,
} from './features/outbox';
import {
  getLanguageBreakdown as getSearchLanguageBreakdown,
  getLowCTRSearches,
  getMetrics as getSearchMetrics,
  getTopSearches,
  getZeroResultSearches,
  record as recordSearchLog,
} from './features/search-logs';
import {
  cancel as cancelTimer,
  claimDue as claimDueTimers,
  markCompleted as markTimerCompleted,
  markFailed as markTimerFailed,
  schedule as scheduleTimer,
} from './features/timers';

export { PLATFORM_ERROR_CODES } from './constants';
export { withTransaction } from './helpers';

export const outbox = {
  enqueue: enqueueOutbox,
  claimPending: claimPendingOutbox,
  markProcessed: markOutboxProcessed,
  markFailed: markOutboxFailed,
};

export const audit = {
  record: recordAudit,
  listByEntity: listAuditByEntity,
};

export const timers = {
  schedule: scheduleTimer,
  cancel: cancelTimer,
  claimDue: claimDueTimers,
  markCompleted: markTimerCompleted,
  markFailed: markTimerFailed,
};

export const flags = {
  get: getFlag,
  set: setFlag,
  list: listFlags,
};

export const notifications = {
  create: createNotification,
  markRead: markNotificationRead,
  markAllRead: markAllNotificationsRead,
  getUnread: getUnreadNotifications,
  getAll: getAllNotifications,
  getUnreadCount: getUnreadNotificationCount,
};

export const searchLogs = {
  record: recordSearchLog,
  getMetrics: getSearchMetrics,
  getTopSearches,
  getZeroResultSearches,
  getLowCTRSearches,
  getLanguageBreakdown: getSearchLanguageBreakdown,
};

export type {
  AuditLog,
  FeatureFlagRow,
  NotificationRow,
  OutboxRow,
  PlatformActor,
  PlatformDatabase,
  PlatformErrorCode,
  PlatformExecutor,
  PlatformTransaction,
  TimerRow,
} from './types';
export type { AuditRecordInput } from './features/audit';
export type { FeatureFlagSetInput } from './features/flags';
export type { CreateNotificationInput } from './features/notifications';
export type {
  LanguageBreakdown,
  LowCTRSearch,
  SearchAnalyticsMetrics,
  SearchLogRecordInput,
  TopSearchQuery,
  ZeroResultSearch,
} from './features/search-logs';
export type {
  OutboxClaimOptions,
  OutboxEnqueueInput,
  OutboxMarkFailedInput,
  OutboxMarkFailedResult,
  OutboxMarkProcessedInput,
} from './features/outbox';
export type {
  TimerCancelInput,
  TimerClaimOptions,
  TimerMarkCompletedInput,
  TimerMarkFailedInput,
  TimerMarkFailedResult,
  TimerScheduleInput,
} from './features/timers';
