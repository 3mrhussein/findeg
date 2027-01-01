/**
 * Shared domain error constructors and browser-safe `Result` helpers (`@findeg/domain-errors`).
 *
 * Each constructor is defined once here so `instanceof` holds across every package that
 * throws or catches it. This package imports no environment, session, database or Backend
 * code; Backend's other error classes extend `DomainError` from here.
 */
export {
  DomainError,
  NotAuthorizedError,
  ResourceNotFoundError,
  ValidationError,
  ValidationErrors,
  ok,
  err,
  isOk,
  isErr,
  assertInvariant,
} from './helpers';
export type { Err, Ok, Result, ResultError } from './types';
