# Architecture Guardrails (Architecture v2)

Quick reference for agents working in FindEg. Grounded in [ADR-0022](../adr/0022-bounded-contexts-data-ownership-and-platform-spine.md), [ADR-0023](../adr/0023-application-seam-and-error-model.md), and [ADR-0026](../adr/0026-payments-ledger-and-delivery-fees.md).

## 1. Nine-Schema Ownership Map (56 Tables) & Acyclic Schema FK DAG

| Postgres Schema | Tables | Count | Allowed Cross-Schema FK Targets |
| --- | --- | ---: | --- |
| `platform` | `audit_log`, `notifications`, `outbox`, `search_logs`, `server_logs`, `timers`, `feature_flags`, `synthetic_data_marker` | 8 | **None** (zero outgoing FKs) |
| `identity` | `users`, `auth_accounts`, `password_credentials`, `organizations`, `roles`, `permissions`, `role_permissions`, `user_roles`, `user_permissions`, `organization_memberships`, `guest_principals`, `addresses`, `sessions` | 13 | **None** |
| `catalog` | `brands`, `categories`, `collections`, `collection_tags`, `attributes`, `product_attributes`, `products`, `product_variants`, `variant_images`, `variant_attributes`, `tags`, `product_tags`, `reviews`, `review_helpful_votes` | 14 | `identity` (legacy `reviews.user_id` only until P4 deletes reviews) |
| `partners` | `business_partners`, `partner_access_history`, `partner_invitations`, `partner_invitation_tokens`, `partner_memberships` | 5 | `identity` |
| `school_lists` | `partner_school_profiles`, `school_supply_lists`, `school_supply_list_items` | 3 | `partners`, `catalog` |
| `pricing` | `discount_rules`, `list_offers` | 2 | `school_lists`, `catalog` |
| `orders` | `orders`, `order_items`, `order_notes`, `checkout_idempotency`, `guest_access_requests`, `guest_access_codes` | 6 | `identity`, `catalog`, `partners`, `school_lists` |
| `inventory` | `warehouses`, `inventory_balances`, `stock_movements`, `stock_reservations` | 4 | `catalog`, `identity`, `orders` |
| `payments` | `payment_methods` | 1 | `identity`, `orders` |

## 2. Cross-Schema Foreign Key Contract

- **Allowed action:** `ON DELETE RESTRICT` only.
- **Forbidden across schemas:** `ON DELETE CASCADE` and `ON DELETE SET NULL`.
- **`platform` rule:** zero outgoing FKs; store immutable actor/user snapshot scalars instead.
- **Deletions:** Entities referenced across contexts are deactivated, archived, or anonymized — never hard-deleted. Deleting an unreferenced draft calls the dependent context's explicit tx-scoped cleanup function first (e.g., `inventory.deleteUnusedVariantBalances(tx, variantIds)`), with `ON DELETE RESTRICT` as the DB guard.

## 3. Context Code Dependency DAG (L0–L7)

- **L0:** `@findeg/domain-errors` (hosts browser-safe `Result<T, E>` and `assertInvariant`), `@findeg/domain`, `@findeg/env`
- **L1:** `@findeg/db` (exports only `./connection`, `./types*`, `./schema/<ctx>`), `@findeg/platform` (replaces legacy `@findeg/backend`)
- **L2:** `@findeg/catalog`, `@findeg/identity`, `@findeg/payments` (`@findeg/platform/contracts` only)
- **L3:** `@findeg/inventory` (→ `catalog`), `@findeg/school-lists` (→ `catalog`)
- **L4:** `@findeg/pricing` (→ `catalog`, `school-lists`)
- **L5:** `@findeg/orders` (→ `catalog`, `inventory`, `pricing`, `identity`, `school-lists`, `payments` [read-only status query])
- **L6:** `@findeg/partners` (→ `identity`, `orders` [read query])
- **L7:** `frontend/storefront`, `frontend/dashboard` (via `src/data/<ctx>/{queries,actions}.ts` only), worker

Import and export rules:
- Context packages may import **only** their own `@findeg/db/schema/<ctx>` subpath, never another context's schema subpath or internals.
- No root `@findeg/db` schema barrel, `relations.ts`, or root `db/src/index.ts`; `db/src/queries/` was retired and deleted in Phase 2b (#693).
- Cross-context reads compose parallel batch-by-ID public queries at the app seam or consuming context — zero cross-schema SQL JOINs, zero N+1 queries.
- Every context `src/index.ts` uses explicit named exports; wildcard `export *` is forbidden.
- `orders` reads derived payment status synchronously in-transaction via `@findeg/payments` (no `orders.payment_view`).

## 4. Drizzle ORM Query Standard

- **Typed query builder everywhere:** Standardize on `tx.select()`, `tx.insert()`, `tx.update()`, and `tx.delete()` with typed operators (`eq`, `and`, `or`, `inArray`, `exists`, `isNull`, `ilike`).
- **No `.query.*` relational API:** Do not use Drizzle's `.query.*` API; it relies on a global merged schema object and weakens per-context `@findeg/db/schema/<ctx>` isolation.
- **Strict `sql\`...\`` scope:** Reserve `sql\`...\`` strictly for typed column/expression fragments (e.g., JSONB `->>` accessors, `COALESCE`, `SUM`, `count(*)`) referencing typed Drizzle column objects. Raw `FROM` / `JOIN` table names inside `sql\`...\`` strings are forbidden.
- **Legacy raw-SQL subqueries retired:** `db/src/queries/` was deleted in Phase 2b (#693); context packages use typed Drizzle queries plus parallel batch-by-ID composition.

## 5. Drizzle Migration Protocol for Parallel Agents

- **One unified stream:** All migrations live in `db/migrations/`. Never run `db:push` (removed in Phase 2a).
- **Serialize schema-migrating tickets:** Tickets that alter schema or generate migrations must be chained with blocking edges; disjoint non-migration tickets run in parallel.
- **Never hand-edit migration metadata:** Do not manually merge or edit `db/migrations/meta/_journal.json` or snapshot JSON files.
- **Discard-and-Regenerate protocol** when `origin/develop` advances ahead of your branch:
  1. Fetch and merge/rebase `origin/develop`.
  2. Discard only your branch's newly generated migration SQL/snapshot/journal additions.
  3. Re-run `drizzle-kit generate` on top of the updated schema state.
  4. Re-run `drizzle-kit check`, apply to a clean DB, and verify zero schema drift before opening/updating the PR.

## 6. Mechanical CI Gate (`pnpm test:architecture` & `CI / Gate`)

1. Live Postgres integrity introspection (`db:check-integrity`: 56-table map, zero cross-schema `CASCADE`/`SET NULL`, zero outgoing `platform` FKs, acyclic schema FK DAG).
2. `dependency-cruiser` enforcing the acyclic context DAG and strict `@findeg/db/schema/<ctx>` scoping (zero root barrel or `db/src/schema/<other>` imports).
3. `@findeg/db` surface lock (`scripts/architecture/db-surface.test.mjs`): deleted legacy paths stay absent, `db/package.json` `exports` locked strictly to `./connection`, `./types*`, and the 9 `./schema/<ctx>` subpaths, and zero `.query.*` calls or legacy `@findeg/db` barrel/query imports.
4. Static raw-SQL scanner (`scripts/architecture/raw-sql-scanner.mjs`) covering `db/src/**`, `packages/*/src/**`, `backend/src/**`, and `frontend/*/src/**` — flagging cross-schema table names, retired schemas, and raw `FROM`/`JOIN`/`INTO`/`UPDATE`/`DELETE FROM` table references inside `sql\`...\`` strings.
5. `drizzle-kit check`, clean fresh-DB apply, and zero-drift check.
6. Explicit named exports check (`scripts/architecture/explicit-exports.test.mjs`: zero wildcard `export *` across context, platform, and `domain-errors` `src/index.ts`).
7. Shrink-only ESLint no-throw rule (`findeg/no-context-throw` + `scripts/architecture/no-context-throw-allowlist.json`) forbidding raw `throw` in non-allowlisted context command/query modules while allowing `err('CODE')` and `assertInvariant`.
8. App-seam `server-only`, shrink-only `'use server'` `defineAction` export-enumeration gate (`scripts/architecture/define-action-gate.test.mjs` + `define-action-allowlist.json`), and client-bundle source-map checks (see [ADR-0030](../adr/0030-security-baseline.md)).
9. Serialized migration ticket DAG in planning and orchestration.
