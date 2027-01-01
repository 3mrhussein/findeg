---
status: accepted
---

# Bounded contexts, data ownership and the platform spine

FindEg is a modular monolith: one codebase and one Postgres database, used by two Next.js apps and one worker process. Its business code is split into eight bounded contexts and a platform layer. Each context owns one Postgres schema, enforces cross-schema references with `ON DELETE RESTRICT` foreign keys, and is used only through its public entry point.

This is the target, not today's code. See Consequences for what is still legacy.

This ADR supersedes ADR-0001, ADR-0016 and ADR-0020, and the outbox part of ADR-0008. It reflects Architecture v2 after reverting PR #677 via PR #679.

Sources: [#631](https://github.com/3mrhussein/findeg/issues/631), [#637](https://github.com/3mrhussein/findeg/issues/637), [#638](https://github.com/3mrhussein/findeg/issues/638), [#679](https://github.com/3mrhussein/findeg/pull/679), [#680](https://github.com/3mrhussein/findeg/issues/680), [#681](https://github.com/3mrhussein/findeg/issues/681), [#682](https://github.com/3mrhussein/findeg/issues/682).

## Decisions

- **Eight contexts and a platform layer.** The contexts are Catalog, Inventory, Pricing, Identity, Orders, Payments, School Lists and Partners. Platform (`@findeg/platform`) is not a business context; it holds the shared mechanisms that contexts use: `withTransaction`, the outbox, the append-only audit log, worker timers, feature flags, external ports and event contracts. It replaces legacy `@findeg/backend`, which is retired incrementally.
- **One schema per context with `ON DELETE RESTRICT` cross-schema foreign keys.** Each table belongs to exactly one Postgres schema: `catalog`, `inventory`, `pricing`, `identity`, `orders`, `payments`, `school_lists`, `partners` or `platform`. Every cross-schema foreign key uses `ON DELETE RESTRICT` — zero `ON DELETE CASCADE` and zero `ON DELETE SET NULL` cross schemas. Postgres enforces referential integrity and automatic `FOR KEY SHARE` concurrency protection against phantom-row races. Entities referenced across contexts are deactivated, archived or anonymized rather than hard-deleted; deleting an unreferenced draft calls the dependent context's explicit transaction-scoped cleanup function first, with `ON DELETE RESTRICT` as the unbypassable database guard.
- **Zero outgoing foreign keys from `platform`.** `platform.audit_log`, `platform.notifications` and `platform.search_logs` store immutable actor/user snapshot scalars with no foreign keys pointing into business schemas.
- **Strictly acyclic schema FK DAG.** Cross-schema foreign keys may point only downward along `platform`, `identity`, `catalog` (roots; legacy `catalog.reviews.user_id -> identity.users` remains `RESTRICT` until Phase 4 deletes reviews) → `partners` (`identity`) → `school_lists` (`partners`, `catalog`) → `pricing` (`school_lists`, `catalog`) → `orders` (`identity`, `catalog`, `partners`, `school_lists`) → `inventory` (`catalog`, `identity`, `orders`) and `payments` (`identity`, `orders`).
- **`@findeg/db` owns physical schemas and unified migrations; contexts own all queries.** `@findeg/db` exports only `./connection`, `./types` and nine per-context schema subpaths (`./schema/<ctx>`), with no root schema barrel. Keeping physical schema definitions in `@findeg/db` avoids circular workspace dependencies (such as `@findeg/orders -> @findeg/inventory` in TypeScript vs. `inventory.stock_reservations -> orders.orders` in SQL). All queries move out of `db/src/queries/` into their owning `packages/<ctx>/src/` in Phase 2b, and `db/src/queries/` is deleted. `dependency-cruiser` forbids any context from importing another context's `@findeg/db/schema/*` subpath.
- **Cross-context changes go through functions.** A context changes another context's data only by calling its exported functions, inside the same transaction when the change must be atomic. It never writes another schema's tables directly.
- **Direct transactional reads for `orders -> payments`.** `orders` reads derived payment status synchronously in the same Postgres transaction via `@findeg/payments`'s public read query (`orders -> payments`, acyclic). `payments` never imports `orders`. There is no duplicated `orders.payment_view` projection.
- **Events for reactions.** Contexts react to each other through outbox events whose payload schemas live in `@findeg/platform/contracts`, so a context can react to an event without importing its publisher. Each event carries an id and a schema version, and consumers must tolerate redelivery. The partner report reads through an orders query. Orders owns guest access.
- **Transactional outbox and one worker.** A change that must be announced writes its outbox row in the same transaction as the change. One worker process runs the outbox drainer and due timers on platform tables, with no external queue and no external cron. Nothing drains the outbox inside a web request.
- **Audit log.** Every change made by staff, and every order change including customer order acceptance, writes an append-only entry to `platform.audit_log` in the same transaction as the change.
- **Single unified Drizzle migration stream.** All schema migrations live in one unified `db/migrations/` stream. `db:push` is removed, and there is no data migration, dual running or strangler because there is no live data. Parallel branches follow the Discard-and-Regenerate protocol (never hand-edit `db/migrations/meta/_journal.json` or snapshots), and schema-migrating tickets are serialized via blocking edges.
- **Typed Drizzle ORM query standard.** All data access standardizes on Drizzle's typed query builder (`tx.select()`, `tx.insert()`, `tx.update()`, `tx.delete()` and typed operators). Drizzle's `.query.*` relational API is forbidden because it relies on a global merged schema object and weakens per-context schema isolation. `sql\`...\`` template literals are restricted strictly to typed column/expression fragments (e.g., JSONB `->>`, `COALESCE`, `SUM`, `count(*)`) referencing typed Drizzle column objects; raw `FROM` / `JOIN` table names in `sql\`...\`` strings are forbidden.
- **Existing features keep working.** Existing tables move into their context's schema in one pass, converting cross-schema `CASCADE`/`SET NULL` foreign keys to `ON DELETE RESTRICT` and dropping the three outgoing `platform` foreign keys. Every existing feature keeps working in every phase. Each later phase rebuilds its own context and deletes the code it replaces.
- **7-layer mechanical CI enforcement.**
  1. Live Postgres integrity introspection (`db:check-integrity`: 54-table map, zero cross-schema `CASCADE`/`SET NULL`, zero outgoing `platform` FKs, acyclic schema FK DAG).
  2. `dependency-cruiser` enforcing the acyclic context code DAG and `@findeg/db/schema/<ctx>` scoping.
  3. Static raw-SQL cross-schema scanner.
  4. `drizzle-kit check`, clean fresh-DB apply, and zero-drift check.
  5. App-seam `server-only`, `defineAction`, and client-bundle source-map checks.
  6. Explicit named exports check (no wildcard `export *` on context `src/index.ts`).
  7. Serialized migration ticket DAG in planning and orchestration.

## Considered options

- **Zero cross-schema foreign keys (PR #677 / prior ADR-0022).** Reverted via PR #679. Dropping all cross-schema FKs pushed referential integrity and row-existence locking out of Postgres into manual application hooks, locks and validations — directly exposing a phantom-row `updateStock`/`deleteVariant` TOCTOU race, a `ProductService.delete()` hook bypass, a settled-reservation delete guard bug, unvalidated school-list `variantId` inserts, and broken user-deletion expectations. For a single-developer modular monolith on one Postgres database, `ON DELETE RESTRICT` provides far stronger safety with less code while keeping clean boundaries.
- **Per-schema migration streams.** Rejected in favour of one unified Drizzle migration stream with `drizzle-kit check`, drift checks and serialized migration tickets, avoiding multi-journal ordering bugs across cross-schema FKs.
- **`orders.payment_view` event projection.** Rejected: because `orders` can safely depend on `@findeg/payments` without creating a cycle, synchronous in-transaction reads remove stale projection races during `confirmOrder`.
- **Six contexts**, the earlier backlog split, or **five contexts**. Rejected: pricing breaks the `catalog <-> school_lists` cycle and payments isolates ledger, unmatched-transfer and gateway lifecycles.
- **Switching off unrebuilt features** or **running old and new schemas side by side**. Rejected: every existing feature keeps working in every phase, and there is no live data to dual-run.
- **Feature barrels under `backend` (ADR-0001), a package per context sharing one database package (ADR-0020), and temporary Orders feature and schema entries (ADR-0016).** Replaced by schema-scoped `@findeg/db/schema/<ctx>` subpaths and context-owned queries behind explicit public exports.
- **A checkout-only outbox drained after the response and by a sweeper route (ADR-0008).** Replaced by the single worker process.
- **A queue library or job runner** (pg-boss, Graphile Worker, platform cron) or **an external message broker**. Rejected: the worker runs on platform tables with no extra infrastructure dependency.
- **A separate API tier, separate repos, or one service per context.** Rejected: there is one developer, and one transaction across order, stock and payment needs one database.

## Consequences

- The single Postgres database guarantees both ACID transactions across contexts and unbypassable `ON DELETE RESTRICT` referential integrity.
- Extracting a context to its own database in the future would require dropping its cross-schema `ON DELETE RESTRICT` foreign keys and switching those reads to snapshots/events — an intentional deferred cost rather than an upfront tax.
- The code today on `develop` has six legacy schemas, legacy cross-schema `CASCADE`/`SET NULL` foreign keys, outgoing `platform` FKs and the legacy outbox path. Until Phase 2a (#682) and Phase 2b (#680) land, those legacy paths remain in place and the CI checks above are not yet active.
