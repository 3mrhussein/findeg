export type {
  DomainError,
  NotAuthorizedError,
  ResourceNotFoundError,
  ValidationError,
  ValidationErrors,
} from './helpers';

/**
 * Structured error payload carried by a failed `Result` (ADR-0023).
 */
export interface ResultError<E extends string = string> {
  readonly code: E;
  readonly details?: Record<string, unknown>;
}

/**
 * Successful `Result` variant.
 */
export interface Ok<T> {
  readonly ok: true;
  readonly data: T;
}

/**
 * Failed `Result` variant.
 */
export interface Err<E extends string = string> {
  readonly ok: false;
  readonly error: ResultError<E>;
}

/**
 * Discriminated result union shared by clients, server actions, contexts and `@findeg/platform`.
 */
export type Result<T, E extends string = string> = Ok<T> | Err<E>;
