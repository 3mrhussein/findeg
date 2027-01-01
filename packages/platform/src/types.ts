import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@findeg/db/schema/platform';
import type { PLATFORM_ERROR_CODES } from './constants';

type SchemaDatabase = PostgresJsDatabase<typeof schema>;
type SchemaTransaction = Parameters<Parameters<SchemaDatabase['transaction']>[0]>[0];

/**
 * Structural transaction surface derived from the scoped `platform` schema.
 * Avoids Drizzle's invariant `schema`/`relations` mismatch when full-schema callers pass `tx`.
 */
export type PlatformTransaction = Pick<
  SchemaTransaction,
  'select' | 'insert' | 'update' | 'delete' | 'rollback'
>;

/**
 * Structural database surface derived from the scoped `platform` schema.
 */
export type PlatformDatabase = Pick<SchemaDatabase, 'select' | 'insert' | 'update' | 'delete'> & {
  transaction<T>(fn: (tx: PlatformTransaction) => Promise<T>): Promise<T>;
};

export type PlatformExecutor = PlatformDatabase | PlatformTransaction;

export type PlatformErrorCode = (typeof PLATFORM_ERROR_CODES)[keyof typeof PLATFORM_ERROR_CODES];

export interface PlatformActor {
  readonly userId: number;
  readonly realm: 'staff' | 'customer' | 'partner' | 'guest-order';
  readonly permissionCodes?: readonly string[];
  readonly organizationId?: string;
}

export type {
  AuditLog,
  FeatureFlagRow,
  Notification as NotificationRow,
  OutboxRow,
  OutboxStatus,
  TimerRow,
} from '@findeg/db/schema/platform';
