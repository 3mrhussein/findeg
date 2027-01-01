/**
 * Public entry point for `@findeg/platform` (ADR-0022, ADR-0023).
 *
 * Uses explicit named exports only (no wildcard `export *`) and stays
 * connection-free on import: `@findeg/db/connection` is loaded lazily only when
 * callers omit an explicit database/transaction executor.
 */
import {
  create as createAudit,
  getAll as getAllAuditLogs,
  getRecent as getRecentAuditLogs,
  listByEntity as listAuditByEntity,
  record as recordAudit,
} from './features/audit';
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
  backoffSeconds as outboxBackoffSeconds,
  claimNext as claimNextOutbox,
  claimPending as claimPendingOutbox,
  countByStatus as countOutboxByStatus,
  enqueue as enqueueOutbox,
  getById as getOutboxById,
  listExhausted as listExhaustedOutbox,
  markAttemptFailed as markOutboxAttemptFailed,
  markDelivered as markOutboxDelivered,
  markExpired as markOutboxExpired,
  markFailed as markOutboxFailed,
  markProcessed as markOutboxProcessed,
  OUTBOX_DELIVERED_RETENTION_DAYS,
  OUTBOX_LEASE_SECONDS,
  OUTBOX_MAX_ATTEMPTS,
  purgeDelivered as purgeDeliveredOutbox,
  requeueExhausted as requeueExhaustedOutbox,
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
import { assertSyntheticDataMarker } from './features/synthetic-guard';

export { PLATFORM_ERROR_CODES } from './constants';
export { withTransaction } from './helpers';
export { assertSyntheticDataMarker };

export const outbox = {
  OUTBOX_LEASE_SECONDS,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_DELIVERED_RETENTION_DAYS,
  backoffSeconds: outboxBackoffSeconds,
  enqueue: enqueueOutbox,
  claimNext: claimNextOutbox,
  claimPending: claimPendingOutbox,
  markDelivered: markOutboxDelivered,
  markExpired: markOutboxExpired,
  markProcessed: markOutboxProcessed,
  markFailed: markOutboxFailed,
  markAttemptFailed: markOutboxAttemptFailed,
  purgeDelivered: purgeDeliveredOutbox,
  countByStatus: countOutboxByStatus,
  getById: getOutboxById,
  listExhausted: listExhaustedOutbox,
  requeueExhausted: requeueExhaustedOutbox,
};

export const audit = {
  record: recordAudit,
  create: createAudit,
  getAll: getAllAuditLogs,
  getRecent: getRecentAuditLogs,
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
  OutboxStatus,
  PlatformActor,
  PlatformDatabase,
  PlatformErrorCode,
  PlatformExecutor,
  PlatformTransaction,
  TimerRow,
} from './types';
export type { AuditLogFiltersInput, AuditRecordInput } from './features/audit';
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
  ClaimedOutboxRow,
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
