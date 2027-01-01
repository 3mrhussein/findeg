---
status: accepted
---

# Bounded contexts, data ownership and the platform spine

FindEg is a modular monolith: two Next.js apps and one worker process share one Postgres database. Its business code is split into eight bounded contexts and a platform layer. Each context owns one Postgres schema, refers to other contexts by id only, and is used only through its public entry point.

This is the target architecture. The code today still has six legacy schemas and 21 cross-schema foreign keys, and none of the rules below is enforced yet. The moves are scheduled in [#649](https://github.com/3mrhussein/findeg/issues/649) and [#651](https://github.com/3mrhussein/findeg/issues/651).

This ADR supersedes ADR-0001, ADR-0016 and ADR-0020, and the outbox part of ADR-0008.

Sources: [#631](https://github.com/3mrhussein/findeg/issues/631), [#637](https://github.com/3mrhussein/findeg/issues/637), [#638](https://github.com/3mrhussein/findeg/issues/638), [#649](https://github.com/3mrhussein/findeg/issues/649), [#651](https://github.com/3mrhussein/findeg/issues/651), [#652](https://github.com/3mrhussein/findeg/issues/652), [#653](https://github.com/3mrhussein/findeg/issues/653), [#654](https://github.com/3mrhussein/findeg/issues/654), [#655](https://github.com/3mrhussein/findeg/issues/655).

## Decisions

- **Eight contexts and a platform layer.** The contexts are Catalog, Inventory, Pricing, Identity, Orders, Payments, School Lists and Partners. Platform is not a context. It holds the shared mechanisms that contexts use: the outbox, the audit log, worker timers, feature flags, the media port and the event contracts.
- **One schema per context, ids across contexts.** Each table belongs to exactly one schema: `catalog`, `inventory`, `pricing`, `identity`, `orders`, `payments`, `school_lists`, `partners` or `platform`. No foreign key crosses schemas. A context refers to another by id, and keeps a snapshot where history matters.
- **Cross-context changes go through functions.** A context changes another context's data only by calling its exported functions, inside the same transaction when the change must be atomic. It never writes another schema's tables directly.
- **Events for reactions.** Contexts react to each other through outbox events. Event payload schemas live in a platform contracts folder, so no context imports another's code. Each event carries an id and a schema version, and consumers must tolerate redelivery. Orders keeps its own view of payments, fed by payment events. The partner report reads through an orders query. Orders owns guest access.
- **Transactional outbox and one worker.** A change that must be announced writes its outbox row in the same transaction as the change. The worker delivers it afterwards, at least once. One worker process runs the outbox drainer and due timers. It runs on platform tables, with no external queue and no external cron. Nothing drains the outbox inside a web request.
- **Audit log.** Every change made by staff writes an append-only entry to the platform audit log, in the same transaction as the change.
- **One fresh migration baseline per schema.** Each schema's baseline is generated from its re-homed schema files. There is no data migration, dual running or strangler, because there is no live data. Migrations are the only path, and the `db:push` path is removed.
- **Existing features keep working.** Existing tables move into their context's schema in one pass. Their columns are unchanged, except that cross-schema foreign keys are dropped. Every existing feature keeps working in every phase. Each later phase rebuilds its own context and deletes the code it replaces.
- **Enforcement.** dependency-cruiser enforces the context import rules: no imports of another context's internals or schema modules, no deep imports, and no cycles. Package `exports` maps stay the public surface. CI data checks read each table's schema and each foreign key from the migrated database. A static check flags raw SQL that names another context's schema, because dependency-cruiser cannot see SQL strings.

## Considered options

- **Six contexts**, the earlier backlog split. Rejected: pricing and payments have their own invariants and rates of change, so they are separate contexts.
- **Five contexts**, folding pricing into catalogue and payments into orders. Rejected for the same reason.
- **Switching off unrebuilt features until their phase.** Rejected: every existing feature keeps working in every phase.
- **Running old and new schemas side by side.** Rejected: with no live data there is nothing to keep in step, and no dual running is needed.
- **Shared schema with cross-schema foreign keys**, the current design. Rejected in favour of ids only. The cost is that integrity across contexts moves from the database to code and reconciliation.
- **Lint rules alone**, without CI data checks. Rejected: tools alone leave gaps in the data.
- **Feature barrels under `backend` (ADR-0001), a package per context sharing one database package (ADR-0020), and the three-entry Orders contract (ADR-0016).** Replaced by schema-owning contexts, each with one public entry point.
- **A checkout-only outbox, drained after the response and by a sweeper route (ADR-0008).** Replaced by the worker, which is now the only drainer.
- **A queue library or job runner** (pg-boss, Graphile Worker, or platform cron). Rejected: the worker is a small runner on platform tables, which adds no dependency.
- **Direct calls after commit, or an external message broker.** Rejected: the system stays one deployable.

## Consequences

- One deployable and one database keep one transaction across order, stock and payment possible.
- Integrity across contexts depends on code, reconciliation and the CI checks, not on foreign keys.
- Until the phases in #649 and #651 land, the code keeps its legacy cross-schema foreign keys and the legacy outbox path, and the CI data checks do not exist yet.
