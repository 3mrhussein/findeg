export { SESSION_REALMS } from '@findeg/db/schema/identity';

export const SESSION_TOKEN_BYTES = 32;
export const STAFF_SESSION_TTL_SECONDS = 60 * 60 * 24;
export const STAFF_SESSION_TTL_MS = STAFF_SESSION_TTL_SECONDS * 1000;
