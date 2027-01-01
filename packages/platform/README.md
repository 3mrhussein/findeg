# @findeg/platform

Shared platform spine for FindEg (ADR-0022, ADR-0023).

Exports:

- `@findeg/platform` — `withTransaction`, `outbox`, `audit`, `timers`, `flags`, `PLATFORM_ERROR_CODES`, and structural DB/actor types.
- `@findeg/platform/types` — shared platform TypeScript types.
- `@findeg/platform/contracts` — versioned Zod event envelope schemas (`eventId`, `version`, `type`, `payload`).
- `@findeg/platform/ports` — pure external system port interfaces (email, file storage, payment provider).
- `@findeg/platform/worker` — single worker tick runner draining `platform.outbox` and due `platform.timers`.

This package owns no business logic and imports only `@findeg/db/schema/platform` (plus lazy `@findeg/db/connection`). It never imports Next.js, reads cookies/headers, or drains outbox rows during web requests.
