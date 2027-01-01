# Outbox Feature

One general transactional outbox (`platform.outbox`; ADR-0022). A feature writes a message with
`enqueue(tx, id, kind, payload)` on its own transaction; the standalone background worker
(`backend/src/worker/index.ts`, run via `pnpm worker:dev` / `pnpm worker:start`) is the sole
drainer of `platform.outbox` and `platform.timers`.

- **Producers outside Backend** (e.g. `@findeg/orders`) call `outbox.enqueue` from
  `@findeg/platform`, a connection-free entry that writes only on the caller's
  transaction. Claiming, completion and retries go through `@findeg/platform`'s `outbox` helpers.
- **Ids** come from the business fact (`order.accepted:<orderId>`, `order.confirmed:<orderId>`), so
  enqueueing twice is a no-op.
- **Payloads** hold non-PII event fields only (`{ orderId, amountDue, method }`, `{ orderId }`).
  Email bodies are rendered at send time.
- **Claiming** takes due rows `FOR UPDATE SKIP LOCKED` with a 60 second lease; completion is
  guarded by the lease token, so an overlapping or stale drain can't overwrite a newer outcome.
- **Retries** back off 30s × 2^n (capped at 1h) for 8 attempts, then the row is `exhausted` and kept.
- **Secret-bearing rows** whose request has expired end as `expired` (handler returns `'expired'`)
  and are never sent.
- **Email** goes through an injectable `EmailProvider`. When `APP_ENV === 'staging'` or
  `MAIL_ADAPTER === 'log'`, `LoggingEmailProvider` writes strictly `{ eventId, kind, orderId }`
  (omitting `orderId` when absent) with zero PII. Otherwise Resend is used with the row id as
  `idempotencyKey`.

## Kinds

- `order.accepted:<orderId>` (v1 `{ orderId, amountDue, method }`): order-received email, enqueued
  by checkout acceptance.
- `order.confirmed:<orderId>` (v1 `{ orderId }`): structured zero-PII worker log consumer, enqueued
  by `orders.confirmOrder` in the same transaction as stock reservation and audit.
- `order-status:<ref>:<status>`: `shipped`, `delivered` and `cancelled` emails, enqueued by
  `createOrders().changeStatus` in the same transaction as stock settlement and audit. The id carries the status, so a repeated
  transition sends nothing new.
- `guest-access:<requestId>`: guest access code email.
- `partner-invitation:<invitationId>:<delivery>`: Partner Invitation email, enqueued by the caller of
  `invite` / `resendInvitation` (the Dashboard) through the invitation's `enqueue` seam. The
  payload is `{ invitationId }`; `<delivery>` is unique per issue or resend, so a resend is not
  deduplicated. The handler mints a fresh token on every attempt (digest stored beside the
  earlier ones) and ends the row `expired` if the invitation is no longer pending or its Business
  Partner is no longer open.

## Exhausted rows

The Dashboard shows the exhausted count (`countExhaustedOutbox`) and lists the rows
(`listExhaustedOutbox`). Staff retry (`retryOutbox(id)`) puts a row back to `pending` with a fresh
attempt budget; it returns false if the row is no longer exhausted.

## Worker runtime & recurring cleanup timers

Run `pnpm worker:dev` (watch mode, also started automatically by root `pnpm dev` via Turborepo) or
`pnpm worker:start`. The worker polls every `WORKER_POLL_INTERVAL_MS` (default `2000`), drains
`platform.outbox` and `platform.timers`, and shuts down gracefully on `SIGINT`/`SIGTERM`.

Two recurring `platform.timers` jobs are scheduled idempotently on startup and rescheduled per
interval slot:
1. `platform.cleanup.outbox-delivered`: purges `delivered` `platform.outbox` rows older than 30 days.
2. `orders.cleanup.checkout-idempotency`: purges `orders.checkout_idempotency` rows older than 24 hours.
