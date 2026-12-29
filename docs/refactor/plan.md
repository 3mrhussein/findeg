# FindEg refactor plan

Status: planning only. Nothing is built; no code, branch or schema has changed because of this document.

- Drafted: 2026-12-26. Audited at commit `e149bb2a5`.
- Owner approvals of 2026-12-30 are recorded in [approved decisions](../../wiki/approved-decisions.md) and on the refactor map.
- Companion pages: [commerce practices](commerce-practices.md) and the [wiki index](../../wiki/index.md).

**Evidence tags.** [V] checked in the repo in the audit pass · [A] from private audit notes · [I] inference · [U] unverified (not run, not opened, or secondhand) · [N] not checked.

**Inputs.** The business requirements, the as-built audit and the product requirements are kept in private notes outside this repository. Where this plan cites them, it says "private notes". Their content is summarised here only where a decision needs it.

## Settled facts (not reopened)

- **No live customers or orders** (owner, 2026-12-26). The fresh database baseline is unconditional: no data migration, no strangler, no dual-run. Code moves; data does not.
- The map, the wiki and the refactor live in the findeg repository (2026-12-26). An earlier "fresh repository" option is superseded.
- FindEg is a stationery store first. Schools are the first partner segment, an extension. Retail launches first; the school milestone does not block it.
- `backend`, `db` and `packages/*` stay framework-agnostic. No `server-only` marker there. The Next.js apps own that boundary.
- Partner rewards and settlement are deferred ([ADR-0013](../adr/0013-partner-rewards-deferred-to-attributed-order-reads.md)).
- Unclear business areas get a default and go out of scope. No open-gap tickets.

---

## 1. One-page summary

```
 DIAGNOSIS                          TARGET                               ROUTE
 ─────────                          ──────                               ─────
 one shared db package              8 bounded contexts, one schema each  P1  Decide and reset             (S)
 19 cross-schema FKs [A]            + platform; ids only across them     P2a Re-home, keep green          (M)
 131 deep imports into db [A]       one Postgres transaction per         P2b Spine + enforced boundaries  (M)
 identity -> orders import [V]      command; tests fail on violations    P3  Walking skeleton, staging    (M)
 boundary redrawn 4x; data graph    modular monolith: 2 Next apps,       P4  Catalogue, inventory, pricing (L)
 never moved [A]                    1 worker entrypoint, 1 Postgres      P5  Identity and access          (M)
 21 migration files, push path      fresh baseline per schema            P6  Orders, payments, fulfilment (L)
 that bypasses them [A]                                                  P7  RETAIL LAUNCH                (M)
                                                                         P8  Schools and partners         (L)
```

**Diagnosis.** The import graph was redrawn four times (barrels, client splits, packages, the domain package). The data graph never moved: one shared database package holds six schemas, every context reads and writes through it, and ordering writes stock and audit in one transaction [A]. Migration history is patched, and the setup script applies the Drizzle schema by push, bypassing the migrations [A].

**Target.** Eight bounded contexts (catalog, inventory, pricing, identity, orders, payments, school-lists, partners) plus a platform layer. Each context owns one Postgres schema, its tables, its migrations and its public index. Contexts refer to each other by id, never by foreign key. One command is one transaction, and it writes only its own context's tables plus the outbox and audit. Enforcement runs in CI from phase 2b.

**Route.** Nine steps across eight phases. P2 is split in two: P2a re-homes every table and keeps both apps green; P2b adds the spine and the enforcement. Phase 3 is a walking skeleton deployed to staging. Phases 4–6 rebuild the retail core one context at a time, each with a cutover that deletes the old path. Phase 7 is retail launch. Phase 8 adds schools and partners as an extension.

**Where this departs from the working position.**

1. **The cross-context transaction is not at acceptance.** The owner approved reserving stock at staff confirmation (2026-12-30). The earlier ADR says reserve at acceptance and is amended by this plan. Acceptance writes only orders; the one cross-context write (orders plus inventory) happens in `confirmOrder` (§2.3, INV-2, TX-1).
2. **Eight contexts, not six.** Pricing and payments each have their own invariants and change rate (approved 2026-12-30). §2.2 and CTX-1 explain the choice.
3. **"Deploy early" means synthetic data only.** Until counsel answers, staging runs with made-up data (approved 2026-12-30).
4. **In place, with named rewrites.** The audit's verdicts already say the query layer, the session layer and the storefront data layer are rewritten, not ported [A]. "Replace the shared layers" means exactly those.
5. **Scope of the boundary is data, not only imports.** The register makes it testable (DAT-2, TST-2).
6. **"Unchanged in shape" has one exception.** The re-home in P2a drops the cross-schema foreign keys, because DAT-1 forbids them. Every other table keeps its shape until its context's phase.

---

## 2. Target architecture

### 2.1 Apps, contexts, platform, dependency direction

```
            ┌─────────── APPS (Next.js, App Router) ────────────────────────────────┐
            │ storefront (customer, AR/EN)            dashboard (staff)             │
            │ src/data/<context>/*.ts  ◄── server-only modules: THE app seam (SEAM-1)│
            └───────────────┬────────────────────────────────┬─────────────────────┘
                            │ in-process calls, public index only
   ┌────────────────────────▼────────────────────────────────▼──────────────────────┐
   │ CONTEXTS: one package each, one Postgres schema each                            │
   │  catalog   inventory   pricing   identity   orders   payments   school-lists   │
   │                                                       partners                  │
   │  each: index.ts (public) · contracts (event payloads) · schema · migrations ·   │
   │        domain-facing functions taking (tx, clock, ids)                         │
   └───────────┬──────────────────────────────┬─────────────────────────────────────┘
               │ pure rules                    │ platform services
   ┌───────────▼─────────────┐   ┌────────────▼────────────────────────────────────┐
   │ domain (pure, zod-only)  │   │ platform: withTransaction · migrate · outbox ·  │
   │ money, ids, time, rules  │   │ audit · jobs/timers · media · errors · flags    │
   └──────────────────────────┘   └────────────┬────────────────────────────────────┘
                                               │
                        ┌──────────────────────▼───────────────────────┐
                        │ Postgres 16: one database, one schema per    │
                        │ context + platform schema. No cross-schema FK│
                        └──────────────────────────────────────────────┘
```

Worker (same repository, second entrypoint): drains the platform outbox, runs due-time timers, calls context functions. No external cron.

```
 Rules: apps -> contexts (public index) -> domain
        contexts -> platform; contexts -> other contexts only through their index
        no cycles; no context imports another's schema, tables or internals
```

**Context dependency graph (acyclic, checked in phase 2b):**

```
 orders       ──►  catalog, inventory, pricing, identity, school-lists   (public indexes)
 pricing      ──►  catalog, school-lists                              (queries)
 inventory    ──►  catalog                                            (ids)
 school-lists ──►  catalog
 partners     ──►  orders (queries), identity (ids)
 payments     ──►  platform/contracts only (order event schemas)
 orders       ──►  platform/contracts only (payment event schemas)
 catalog, identity ──► nothing
 every context ──► platform
```

Event payload schemas live in `platform/contracts`, owned by the producer and imported by consumers, so neither `orders` nor `payments` imports the other's code. Orders keeps its own **payment view** (`orders.payment_view`), fed by `payment.*` events. Confirmation and dispatch read that local copy, never another schema.

The graph is the target. Until a context is rebuilt, its old code still calls the old paths; P2a removes the identity→orders import and the two cross-schema writes so the graph holds from P2a onward (§4.2).

### 2.2 Context table

| Context | Owns (schema: tables) | Public interface | Emits (outbox) | Depends on |
|---|---|---|---|---|
| **catalog** (`catalog`) | products, variants, variant attributes, attribute definitions, categories, brands, tags, collections, translations, banners | queries: sellable variants, product page, search (behind port); commands: product and variant admin, import (dry-run, commit) | `catalog.product.published`, `catalog.variant.deactivated` | none |
| **inventory** (`inventory`) | warehouses, balances, movements, reservations; supplier-sourced items (P6) | query: availability by variant; tx-commands: `reserve(tx)`, `release(tx)`, `consume(tx)`; adjustments with reason | `inventory.reserved`, `inventory.released` | catalog (ids only) |
| **pricing** (`pricing`) | offers (per line), list-level offer macro (P8), offer schedules | query: `quoteLines(tx, lines, now)`, pure rules in domain; commands: offer admin | `pricing.offer.changed` | catalog (queries), school-lists (queries, P8) |
| **identity** (`identity`) | customer users, addresses, password credentials, sessions, staff accounts and roles, reset tokens | `authenticate`, `resolveSession`, `can(principal, action, resource)`, account and address commands, staff admin | `identity.user.created`, `identity.staff.changed` | none |
| **orders** (`orders`) | orders, order lines (source, list id and version, frozen prices and tax shares), contact and address snapshots, order events, checkout keys, guest access tokens, delivery locations and fees, shipments, cancellations, **payment view** (local copy fed by `payment.*` events) | commands: `acceptOrder(tx, …)`, `confirmOrder(tx, …)`, `cancelOrder`, `reopenOrder`; quote; guest lookup; account order list | `order.accepted` (v1), `order.confirmed`, `order.shipped`, `order.delivered`, `order.cancelled`, `guest.link_issued` | catalog, inventory (tx-command), pricing, identity (ids), school-lists (queries), platform/contracts |
| **payments** (`payments`) | payment events (ledger), payment obligations, customer reports, evidence references, unmatched receipts | commands: `recordCustomerReport`, `verifyReceipt` (Ops); queries: `statusFor(orderId)`, `obligationFor(orderId)` | `payment.reported`, `payment.verified`, `payment.unmatched`, `payment.excess` | platform/contracts only |
| **school-lists** (`school_lists`, P8) | school profiles, lists, list versions, list items, slots, public codes, directory | commands: publish, unpublish, archive; queries: public list by code, directory, list lines for cart | `list.published`, `list.unpublished`, `list.archived` | catalog |
| **partners** (`partners`, P8) | business partners, memberships, invitations, invitation token digests, partner sales aggregates | commands: invite, accept, suspend; query: monthly partner report | `partner.status.changed` | identity (ids), orders (queries) |
| **platform** (`platform`), not a business context | outbox, timers, audit log, media objects, feature flags | `withTransaction`, `outbox.enqueue(tx, event)`, `audit.record(tx, entry)`, timers, `media.put/get` (signed URLs), `flags.get` | none | none; every context calls it |

Every context's `index.ts` exports only its functions and types. Deep imports fail the architecture test (TST-2). Schema tables are never exported from an index.

### 2.3 Order acceptance and confirmation: where the transaction boundary sits

Recommended, and approved 2026-12-30: INV-2 = reserve at confirmation.

```
 Storefront (server module)   orders.acceptOrder            pricing / catalog   inventory     platform
   submit(key, lines, contact, address, method)
   ───────────────►  BEGIN ─────────────────────────────────────────────────────────────────────┐
                     claim checkout key (unique)                                               │
                       replay -> return stored response; changed payload -> conflict           │ ONE
                     quoteLines(tx, lines, now) ───────► offers, base prices, eligibility       │ POSTGRES
                     catalog.sellable(tx, variants) ───► read                                    │ TX
                     availability(tx, variants) ───────────────────────────► read, advisory only│
                     INSERT orders, order_lines (price, offer, list version, tax share)         │
                     audit.record(tx, …) ───────────────────────────────────────────────────────►│
                     outbox.enqueue(tx, order.accepted v1 {orderId, amountDue, method}) ───────►│
                   COMMIT ──────────────────────────────────────────────────────────────────────┘
   ◄─────────────  201 { reference, quote digest }

 After commit (worker, separate transactions): payment obligation, notifications.
   Stock is NOT touched by acceptance.

 Ops (dashboard)              orders.confirmOrder                     inventory          payments
   confirm(orderId)  ───────► BEGIN
                              SELECT orders WHERE id FOR UPDATE; state must allow Confirm
                              inventory.reserve(tx, lines) ────────► FOR UPDATE balances;
                                                                     insert reservations
                              read orders.payment_view (local copy; prepaid orders only)
                              UPDATE state -> Confirmed; audit; outbox order.confirmed
                              COMMIT
                  ◄──────────  200
```

**Transaction rules (TX-2).**

1. One command is one Postgres transaction, opened by `platform.withTransaction`.
2. A context's own code writes directly only to its own tables, plus `platform.outbox` and `platform.audit_log`.
3. To change another context's state, a command calls that context's transaction-scoped command with `tx` (for example `inventory.reserve(tx, lines)`).
4. Cross-context reads inside the transaction use public queries, read-only, or a context's own copy of another context's facts fed by events. Never a read of another schema.
5. A command touches at most two contexts: its own, plus at most one other that it calls in a transaction-scoped command.

Under INV-2 = confirmation, `confirmOrder` is the only command that touches two contexts. Acceptance touches orders only.

**Why an outbox and not a saga.** Acceptance must be all-or-nothing for the customer's order record. A saga would accept a partial order and compensate. The outbox carries only the after-commit work.

**Enforcement** (DAT-2, TST-2): an import rule forbids importing another context's schema modules; a raw-SQL check forbids schema-qualified names from other contexts; a test asserts that `acceptOrder` issues no `inventory.*` write; the `confirmOrder` test asserts its written tables are exactly its declared set.

---

## 3. Architecture decision register

Columns: **ID** · decision · options · **recommendation** · why · cost to change later · **decide by** (phase) · **owner?**. "Owner: approved" means the owner accepted the recommendation on 2026-12-30 (see [approved decisions](../../wiki/approved-decisions.md)).

### 3.1 System, refactor mechanism, contexts, data

| ID | Decision | Options | Recommendation | Why | Cost to change later | Decide by | Owner? |
|---|---|---|---|---|---|---|---|
| SYS-1 | Shape of the system | modular monolith · BFF plus API tier · services per context | Modular monolith: two Next.js apps, one worker entrypoint, one Postgres | One developer; one transaction across order, stock and payment | Low to med if enforced; high if not | P1 | no |
| REF-1 | How the refactor runs | fresh repository · in place with named rewrites · strangler | In place in findeg, phased. Rewrite the named shared layers. No strangler, no dual-run. Worktrees are removed only through `pnpm wt:prune`, after the owner approves a list of any worktree with uncommitted or unmerged work | No live data (settled 2026-12-26) | Low (process) | P1 | no (settled) |
| CTX-1 | Bounded contexts | six · **eight: + pricing, + payments** · five | Eight contexts plus platform | Pricing and payments have their own invariants and change rates | High: each split is a schema and an interface | P1 | **approved** |
| DAT-1 | Data ownership | shared schema with cross-schema FKs (today) · schema per context with cross-schema FKs · schema per context, ids only | Ids only across contexts. Snapshot where history matters. No cross-schema FK. One owning context per table | Integrity moves to code and reconciliation | Med | P2a | no |
| DAT-2 | Enforcing ownership | lint only · lint plus CI data checks · per-context DB roles | Lint plus CI data checks (import rule, raw-SQL schema check, FK-within-schema check) in P2b. Per-context DB roles at the first separate deploy | Tools alone leave data gaps | Low now; med to add roles later | P2b | no |
| TX-1 | Cross-context transaction | (a) acceptance reserves · (b) acceptance writes orders only; confirmation writes orders and inventory in one tx · (c) saga | **(b)**, following INV-2 | Acceptance must be all-or-nothing for the order record | High: changes the acceptance flow and tests | P2b (design), built P3 | no (follows INV-2) |
| TX-2 | Transaction rules | unit of work passed everywhere · per-context tx · saga everywhere | The rules in §2.3 | Clear boundary; no saga | Med | P2b | no |
| MIG-1 | Migration history | keep squashed history · **fresh baseline per schema** · push-only | One generated baseline per schema from the re-homed schema files; archive old SQL files; one path (migrate); delete the push path. Until launch, a context's baseline may be regenerated in the phase that reshapes it | No live data (settled) | Low now | P2a | no (settled) |
| MIG-2 | Post-launch schema changes | ad hoc · expand then contract, with CI lint for destructive SQL | Expand then contract. CI blocks DROP or RENAME unless a prior release added the replacement | Avoids drift | Med if skipped | P7 | no |
| MIG-3 | Features not yet rebuilt, between phases | (A) re-home every table, shape unchanged except the forced FK drop; both apps green after every phase · (B) switch unrebuilt features off · (C) old and new side by side | **(A).** No allowlist. The cross-schema writes and the identity→orders import are fixed in P2a. Each later phase reshapes its context and deletes the old path it replaces | Shop keeps working; no live data | Med | P1 | **approved** |

### 3.2 Domain, application layer, errors, seam, authorization

| ID | Decision | Options | Recommendation | Why | Cost to change later | Decide by | Owner? |
|---|---|---|---|---|---|---|---|
| DOM-1 | Domain model | anemic values · rich pure domain · one domain per area | One pure `domain` package, zod-only: value objects and entities for business concepts only; branded ids; clock and randomness passed in. Keep ADR-0018 | Existing ADRs; purity already holds | Med | P1 (adopt), enforced P2b | no |
| DOM-2 | Derivation | hand-copied enums and labels · derived from domain arrays | DB enums and CHECKs, zod schemas and UI option lists derived from the domain; `satisfies Record<DomainType, …>` for exhaustiveness | One source of truth | Low | P2b | no |
| APP-1 | Application layer | class services · plain functions with explicit dependencies · hexagonal ports everywhere | Plain exported functions per context, dependencies passed in (tx, clock, ids). Ports only for external systems: mail, SMS, storage, payment provider | Less ceremony | Low | P2b | no |
| ERR-1 | Error model | throw everywhere · Result everywhere · hybrid | **Hybrid.** Expected business rejections return `{ok: false, code}` with stable domain codes; invariant and infrastructure failures throw; the seam maps codes to HTTP and UI text; lint forbids `throw` for business rejections | Keeps domain free of HTTP status | Med | P2b | no |
| SEAM-1 | App-to-backend seam | in-process server modules per app · REST route handlers for every app call · typed RPC | **In-process.** `server-only` modules per app (`src/data/<context>/`) call context functions. Route handlers only for outside callers: payment webhooks, cron, public JSON | Owner approved 2026-12-30 | Med: an API later needs contracts | P1 | **approved** |
| SEAM-2 | Authorization at the seam | per-handler checks · shared wrapper plus an enumeration test · policy engine | Every exported server action and route goes through one `authorized({permission, schema}, fn)` wrapper. A test enumerates exports and fails on any unwrapped one | One rule for every entry point | Low | P2b (test), P6 (full) | no |

### 3.3 Orders, payments, fulfilment

| ID | Decision | Options | Recommendation | Why | Cost to change later | Decide by | Owner? |
|---|---|---|---|---|---|---|---|
| ORD-1 | Order aggregate and lines | one list per order · mixed lines · one order per list | One order holds retail lines and lines from several school lists. Each line stores source, list id and list version (empty until P8), gross unit price, offer id and tax share, frozen at acceptance. One shipment per order | Several lists per order from day one (settled) | High | P1 (model) | no |
| ORD-2 | Checkout idempotency | none · key per request · client key per attempt with stored response | Client key per checkout attempt, unique per principal or guest session; replay returns the stored response; changed payload returns a conflict | Standard pattern | Med | P3 | no |
| ORD-3 | Quote and submit | no quote · 15-minute quote with digest · re-check only | Server quote valid 15 minutes, with a digest. Submit must match the digest or the customer reconfirms | Price certainty | Low | P3 | no |
| SM-1 | Order lifecycle | one status enum · separate machines per concern with transition tables · event-sourced | **Separate machines.** Transition table in `domain` with one guard per transition. Customer milestones are a derived view. Reopen is a new cycle (SM-3) | Several concerns change at different rates | High | P3 (prototype), P6 | no |
| SM-2 | Payment status | field on order · derived from payment ledger · gateway as truth | Derived from ledger events (PAY-2) | Single source of truth | High | P6 | no |
| SM-3 | Cancellation and reopen | cancelled is final · reopen at any stage · replacement only | Staff cancel with a reason, audited. Reopen is an audited reinstatement that restarts deadlines and keeps prices. Replacement is a new linked order. Customer self-cancel is out of scope (default) | Operational control | Med | P6 | no (default) |
| PAY-1 | Launch payment methods | cash on delivery only · cash plus transfer methods at launch · cash plus one transfer method | **Cash on delivery at launch.** Manual transfer methods switch on behind a flag once cash runs. Ledger built from day one | Owner approved 2026-12-30 | Low (flag) | P1 | **approved** |
| PAY-2 | Payment ledger | field on order · append-only events with derived status · gateway as truth | Append-only events in `payments`: `customer_reported`, `verified_received`, `cod_collected`, `excess_detected`, `underpaid_noted`, `unmatched_received`, `unmatched_refunded`, `refund_issued`. A customer report never changes status | Status must be verified, not claimed | High if skipped | P6 | no |
| PAY-3 | Verification and unmatched receipts | new finance role · Ops verifies, Admin approves exceptions · Admin only | Ops verify and record. Admin approves exceptions and any cash fallback. Unmatched pool with a refund-eligibility period set in the private notes | The undefined role maps to Ops plus Admin (default) | Low | P6 | no (default) |
| PAY-4 | Digital gateway hook | build now · hook only · none | **Hook only.** Signature verification, dedupe by provider transaction id, writes through the outbox. No provider chosen | Provider not chosen | Low with PAY-2 | P6 | no |
| DEL-1 | Delivery model | flat fee · per-city fee table · courier-quoted fees | **Per-city fee table**, governorate → city → district coverage, every city seeded at 50 EGP. Manual dispatch with a shipment record; courier as free text; no courier API | Owner approved the seed 2026-12-30; launch coverage still open | Low to med | P1 | **approved** (seed) |
| DEL-2 | Fee change control | Admin only · threshold approval · free edit | Ops changes above 25% need Admin approval (pending state). Admin changes are immediate. First fee for a city counts as a change (default). Every change audited | Control without blocking | Low | P6 | no (default) |
| DEL-3 | Snapshots | reference the current fee · snapshot at acceptance | Snapshot fee, governorate, city, district and address on the order at acceptance | History must not move | High if missing | P6 | no |
| CLK-1 | Calling-hours clock | calendar hours · calling hours · both | Calling hours (Sat–Thu 10:00–20:00 Cairo time, no Friday) for call deadlines. Calendar hours for customer-facing promises. Holidays not excluded until a list is supplied (default). Pure function; clock injected | Testable across daylight-saving changes | Med | P6 | no (default) |
| GST-1 | Guest access | guest identity · order-scoped capability token · emailed one-time code | **Order-scoped token:** random, stored in a form that cannot be read back, one active per order; reissue invalidates the previous one; expires after delivery or cancellation. Owned by orders. Guest checkout creates no identity | Least privilege for guests | Med | P3 (minimal), P6 | no |
| GST-2 | Guest tracking channel | email then SMS · email code · email only | Email only until an SMS provider is contracted (default). Resend limits per order and per device; neutral responses for mismatches | No SMS provider chosen | Med | P6 | no (default) |
| AUD-1 | Audit | orders only · sensitive actions · every mutation | Append-only `platform.audit_log` written in the same transaction as the change, for sensitive actions and order changes | One mechanism | Low now | P2b (mechanism), P5 (scope) | no (default) |
| EVT-1 | Outbox | direct calls after commit · transactional outbox · external broker | Outbox row written in the caller's transaction. Worker drains it. At-least-once; consumers dedupe on event id; payloads carry `schemaVersion` | One deployable | Low | P2b | no |
| EVT-2 | Job runner and timers | Graphile Worker · pg-boss · own runner · platform cron | **Own minimal runner** on platform tables; one worker process runs the outbox drainer and due-time timers. No external cron | No new dependency | Low to med | P2b | no |
| NOT-1 | Notifications and providers | keep current provider · mail behind a port · regional provider | Keep the React Email templates. Sends are outbox consumers behind a `Mailer` port. Provider chosen together with HOST-1 | A provider that processes data is part of the hosting question | Low | P1 (with HOST-1), used P5 | yes (with HOST-1) |
| MED-1 | Media and evidence | store raw uploads · re-encode and scan · managed scanner | Payment evidence in a private bucket: JPG, PNG or HEIC up to 5 MB; re-encode strips metadata; malware scan in the worker (tool chosen in P7); short-lived signed URLs; purge after the retention period in the private notes. Catalogue images public, with content-hashed names | Metadata and malware risk | Med | P6 | no |

### 3.4 Money, pricing, catalogue, inventory, search

| ID | Decision | Options | Recommendation | Why | Cost to change later | Decide by | Owner? |
|---|---|---|---|---|---|---|---|
| MON-1 | Money representation | decimal string · integer minor units · float | **Integer minor units (piasters)**, non-negative. Two decimals in the UI. No float anywhere. An amount with more decimals is refused, never rounded | Exact arithmetic | High if float is used | P1 (adopt), built P2b | no |
| MON-2 | Rounding and allocation | round per line · round per invoice · largest-remainder allocation stored per line | Order-level discounts allocated to lines by largest remainder. Allocation stored on each line. Refunds use the stored share. Line sums equal the total exactly | Refunds stay exact | High once receipts exist | P1; tie rule confirmed by P4 | **approved** (method) |
| MON-3 | VAT and tax fields | net with VAT at display · gross with tax derived per line · invoice-level tax | **Gross storage**; tax derived per line at placement. **The VAT rate, and the VAT treatment of the delivery fee, come from the accountant.** No rate appears in the repository | Docs say prices include VAT | High once invoices exist | P1 (method); rate before P4 rounding tests and P6 tax fields | **approved** (method); rate open |
| PRC-1 | Pricing model | per-list percent only · per-line offers with lowest eligible price · both | **Per-line offers**: lowest eligible unit price wins, no stacking. The list-level percent is an authoring macro that writes per-line offers. School offers require an end time | Flexible and testable | High | P4 (engine), P8 | no (default) |
| PRC-2 | Launch promotions | none · one general promotion · full promotions | None beyond base price at launch unless the owner adds one. The engine supports per-line offers | Scope | Low | P4 | no (default) |
| CART-1 | Cart and list selection | server-held cart · client-held cart with server pricing · hybrid | **Client-held** cart and list selection; server prices on every quote and at submit; no server cart in v1 | Simplicity; server prices | Med if a server cart is added | P3 | no (default) |
| CAT-1 | Product, variant and pack | flat SKU per item · product to variants · pack as a separate product | Product to variants. SKU unique, stable, never reused. Exactly one default variant. **A pack is a variant with a base-unit quantity**; stock held in base units | Avoids two stock counts for one item | High for SKU identity | P4 | no |
| CAT-2 | Attributes and specification matching | EAV tables · typed attribute definitions per category · JSON attributes | Typed attribute definitions per category; variant attribute values; exact and specification matching for substitutions | Typed, queryable | Med | P4 (shape), P8 (matching) | no |
| CAT-3 | Bilingual content | a column per locale · translation rows with publish gate · auto-translate | Translation rows per (entity, locale). Products and categories need both locales to publish. School content may be one language. Slugs per locale | Publish safety | Med | P4 | no |
| CAT-4 | Import | form entry only · atomic file import with dry-run · partial import | CSV and XLSX. Dry-run diff: create, update, unchanged, invalid. Any invalid row refuses the file. Keyed by SKU | Safe bulk edits | Low | P4 | no (default) |
| INV-1 | Stock model | mutable counter · movement ledger with balance rows in one transaction · event-sourced | Append-only movements (receive, reserve, release, consume, adjust with reason and actor). Balance rows updated in the same transaction. Available = sum of max(0, on hand − reserved) per warehouse | Cheap to start; auditable | Med | P4 | no (default) |
| INV-2 | Reservation timing | reserve at acceptance · **reserve at confirmation** | **Reserve at confirmation.** Acceptance reads availability advisorily and holds no stock. The supplier check runs before confirmation. Confirmation is the commit point | Owner approved 2026-12-30 | High: changes acceptance and its tests | P1 | **approved** |
| INV-3 | Supplier-sourced stock | owned-only · hybrid per variant · backorder flag | **Hybrid per variant**: owned or supplier-sourced. Sourcing states in inventory. Default operational windows for sourcing and supplier contact; no automatic cancellation | Real supply shapes | Med | P6 | no (default) |
| SRCH-1 | Launch search | PostgreSQL full-text with an Arabic configuration · PostgreSQL trigram with app-side Arabic normalisation · a dedicated engine | **Trigram plus normalisation** (alef variants, ta marbuta, ya, diacritics, digits) in a `search_text` column, behind a search port. No engine until measured relevance fails | Cheap; contained if it must change | Low behind the port | P4 | no |

### 3.5 School lists, partners, identity

| ID | Decision | Options | Recommendation | Why | Cost to change later | Decide by | Owner? |
|---|---|---|---|---|---|---|---|
| SCH-1 | School list versions and public URL | one mutable list · immutable versions with a permanent URL to the latest · per-version public codes | **Immutable published versions** (frozen items and specs). A permanent list URL resolves to the latest published version. Per-version code kept internally. Unpublish is an eligibility change, not a delete | Reproducible orders | Med | P8 | no (default) |
| SCH-2 | Slots and replacement | no slot · one published list per (school, year, grade) with replacement | Keep the slot model. Publishing into an occupied slot archives the predecessor in the same step | Clear ownership of a slot | Med | P8 | no (default) |
| PRT-1 | Partner membership and invitations | inside identity · inside partners · shared RBAC | **Inside partners.** Business partner, memberships and invitations there. Invitation tokens stored as digests. Identity supplies user ids | Partner concerns stay together | Med | P8 | no (default) |
| RPT-1 | Partner monthly report | none · monthly aggregates with small-group folding · full statements | **Monthly sales aggregates.** Rows under three distinct orders are folded into "Other items". Cancelled and refunded orders excluded. No customer data. Read through an orders query. Balances and statements out of scope | Privacy by construction | Low | P8 | no (default) |
| ID-1 | Identity realms | unified RBAC · separate realms in one context · external identity provider | Customers, staff and partner members are separate principal types inside `identity`. No role crosses realms | Separation of audiences | Med | P5 | no |
| ID-2 | Sessions | stateless tokens · **server-side opaque sessions** in identity · Better Auth | One session module in `identity`. Opaque tokens, stored in a non-reversible form, revocable and expiring. One cookie adapter per app. Role changes apply on the next request. Staff move in P3; customers in P5 | Revocation control | Med | P3 (staff), P5 (customers) | no |
| ID-3 | Password hashing | one shared setting · one setting per feature | One approved algorithm and one parameter set, defined in one place and reviewed at the security review | One place to change | Low | P5 | no |
| ID-4 | Authorization | seven-table role model · **static permission matrix** in domain · policy engine | Static matrix for three staff roles (Administrator, Catalogue and Content Editor, Operations) plus customer and partner-member scopes. One `can(principal, action, resource)`. Drop the role tables | Small and testable | Low; med if roles multiply | P5 | no (default) |

### 3.6 Frontend, i18n, caching, SEO

| ID | Decision | Options | Recommendation | Why | Cost to change later | Decide by | Owner? |
|---|---|---|---|---|---|---|---|
| FE-1 | Frontend apps | one app with route groups · **two apps** · SPA plus API | Two Next.js App Router apps (storefront, dashboard), React, Tailwind. Route groups per portal. Read the bundled Next.js docs before Next-specific code | Separate audiences and deploy paths | Med | P3 | no |
| FE-2 | Design system and accessibility | adopt a new design system · **keep `frontend/ui` behind an owned `@findeg/ui` wrapper** · replace the library | Keep `frontend/ui`. Apps import only semantic wrappers, never the underlying primitives directly. Tokens in one file, then CSS variables, then Tailwind. WCAG 2.2 AA. A new design system is out of scope here | Cheap swap | Low | P3 | no |
| I18N-1 | Locale routing, RTL and digits | cookie-only · **path prefix** (`/ar`, `/en`) · subdomains | Path prefix on all public routes with `hreflang`. First-visit language choice with Arabic fallback. Portals bilingual. `dir` set from locale on the server. Western digits for prices and phone numbers (judgment; reviewed in P4) | Indexing | High once indexed | P3 | no (digits flagged) |
| CACHE-1 | Caching | none · tag revalidation on publish · full static | Cache public catalogue and school pages with tag revalidation on publish. Never cache cart, checkout, tracking or payment-instruction pages | Transactional pages are per-session | Low | P7 | no (default) |
| SEO-1 | URL scheme and metadata | decide at launch · decide before first indexed page | Locale-prefixed URLs; per-locale sitemaps; canonical per page. Staging is `noindex`. URL scheme fixed before production indexing | URLs are expensive to change once indexed | High | P3 | no |

### 3.7 Quality, operations, security, hosting, docs

| ID | Decision | Options | Recommendation | Why | Cost to change later | Decide by | Owner? |
|---|---|---|---|---|---|---|---|
| TST-1 | Test lanes and coverage | pyramid · trophy · end-to-end only | Three lanes: pure domain unit tests; context integration tests against real Postgres; a few Playwright journeys. 80% per-file coverage floor on context packages, including untested files. No ratchets | Owner preference: no ratchets | Med | P2b | no |
| TST-2 | Architecture tests | per-context custom lint · one general rule set · none | **One general rule set** in CI: context import rule, schema ownership, no cross-schema FK, no `throw` for business rejections, domain purity, seam enumeration. Tool chosen in the boundary-enforcement ticket | One tool, one configuration | Low | P2b | no |
| CI-1 | CI, release, commits, flags | keep · simplify tiers · drop tiers | Keep the develop-to-main flow, release-please, and one CI workflow with one gate. Simplify the tier policy. Conventional Commit PR titles. Feature flags as a database or env table, no vendor | ADR-0002, ADR-0015 | Low | P1 | no |
| OBS-1 | Observability | logs only · OpenTelemetry · vendor SDK | OpenTelemetry in both apps and the worker. No personal data in logs or analytics. Business metrics: orders awaiting confirmation, SLA breaches, outbox lag. Backend chosen after hosting | Vendor-neutral | Low | P7 | no |
| OBS-2 | SLOs and alerts | product targets · tighter targets · none | **Product-requirement targets as launch commitments** (storefront p95, checkout p95, monthly availability). Burn-rate alerts. The internal API latency figure stays an engineering target | Measurable commitments | Low | P7 | no (default) |
| SEC-1 | Security baseline | ad hoc · explicit baseline | Server-side authorization on every command (SEAM-2). Rate limits on sensitive endpoints. Secure cookie flags. No secrets in the repository. Dependency scanning. Baseline written as an ADR | One baseline, reviewed once | Low | P2b (baseline), P7 (review) | no |
| SEC-2 | Privacy, retention and deletion | retention set by counsel · defaults now · none | Minimise personal data. No raw contact or address data in logs or analytics. Retention periods come from counsel; **no period is invented here**. Account deletion handled by Ops on request, and the privacy page says so | Counsel owns the numbers | Med | P7 (counsel input via HOST-1) | yes (with HOST-1) |
| HOST-1 | Hosting and personal-data location | foreign host · local host · staged choice | **Counsel first, as approved 2026-12-30.** No real customer data stored until counsel answers. Staging uses synthetic data only. Containers and managed Postgres, so a move is configuration. Prefer a local host if one meets the need | Owner approved 2026-12-30; production answer open | High | P1 (ask), staging P3, production P7 | **approved** (ask counsel); production open |
| HOST-2 | Environments | ad hoc · local, staging, production | Local Docker Postgres 16 (same as CI). Staging with synthetic data only. Production after HOST-1. Preview deploys optional | Parity with CI | Low | P3 | no |
| BAK-1 | Backup and restore | logical dumps · managed point-in-time recovery · self-run database | Managed point-in-time recovery. Monthly timed restore drill. Proposed RPO 15 minutes and RTO 4 hours (judgment; to agree) | Recoverability | Low | P7 | no (default) |
| DOC-1 | Docs and ADRs | keep 21 ADRs with supersession chains · **condense to current-state ADRs** · rewrite everything | Current-state ADRs, one per foundation area. Older ADRs moved to a history folder marked non-normative. Context glossaries and a glossary map. A thin `AGENTS.md` that names the history | Current state is what matters | Low | P1 | no |
| DOC-2 | Business source of truth | `docs/business` · product requirements · case by case | The later-dated source governs; owner-settled points override. `docs/business` is rewritten from the resolved set, code-free | One source | Low | P1 | no (default) |

**Count and coverage.** Every register row has one decide-by phase. The owner's eight approvals are recorded in [approved decisions](../../wiki/approved-decisions.md).

---

## 4. Phases

### 4.1 Dependency diagram

```
  P1 Decide and reset (S)
   │
   ▼
  P2a Re-home every table, keep green (M)
   │
   ▼
  P2b Spine and enforced boundaries (M)
   │
   ▼
  P3 Walking skeleton, deployed to staging (M)
   │
   ├───────────────────────────────┐
   ▼                               ▼
  P4 Catalogue, inventory,      P5 Identity and access (M)
     pricing (L)                   │
   │                               │
   └───────────────┬───────────────┘
                   ▼
  P6 Orders, payments, fulfilment (L)
                   │
                   ▼
  P7 RETAIL LAUNCH (M) ◄── HOST-1 production answer (counsel)
                   │
                   ▼
  P8 Schools and partners (L)   extension; not a retail gate
```

P4 and P5 may run in either order: both start from P3, and one developer can only do one at a time.

### 4.2 The rule for features not yet rebuilt (MIG-3 A)

From P2a until a feature's phase, its code keeps running on its re-homed tables through the same paths it uses today. Nothing is switched off and nothing runs side by side with a copy.

- **Shop, customer accounts, school lists and partners** keep working, unchanged in behaviour, through P2a, P2b and P3. P3 adds the new foundation under the existing retail path; it does not narrow the shop. (Owner approved 2026-12-30.)
- **Each phase deletes the old path it replaces, in that same phase.** The build fails if anything still imports a deleted path.
- **Each phase's exit criteria include a green build and suite.** The suite is the P1 baseline plus the tests the phase adds.

Cross-schema writes and imports that exist today are fixed in P2a, not allowlisted: the partners write to identity users becomes an identity function call; acceptance's stock write becomes a call to an inventory function that takes `tx`; the identity→orders import (`packages/identity/src/features/accounts/helpers.ts:14`) moves to orders [I: the caller and its purpose are confirmed in P2a]. After P2a, identity depends on nothing, and no exception list exists.

### P1. Decide and reset (size S)

- **Goal.** Close the owner's decisions, record the defaults, and set up the current-state ADR set. Stop feature work on develop.
- **Decisions closed first.** Owner-approved items: HOST-1 (ask counsel first), INV-2 with TX-1, CTX-1, SEAM-1, PAY-1, DEL-1 (seed), MON-2 and MON-3 (method; the VAT rate itself comes from the accountant before P4 and P6), MIG-3. Adopted without a ticket: the rows whose recommendation is settled (DOM-1, MON-1, REF-1, SYS-1, CI-1, DOC-1, DOC-2).
- **Work.**
  1. Owner decides the open items in the map. Each answer is recorded in the ADR it shapes.
  2. Write the current-state ADR set (DOC-1) from this register. Each ADR has one decision, the rejected options, and the reason.
  3. Run the suite-baseline and hosting-facts research. Counsel gets a checklist from the owner.
  4. Freeze feature work on develop. Worktree cleanup only through `pnpm wt:prune`: list for the owner every worktree that has uncommitted or unmerged work, and remove the rest only after the owner approves the list.
- **Migrated, kept, deleted.**
  - Kept: `packages/domain` (carried to P2b), `docs/business/*.md` (source until rewritten), `docs/adr/` (moved to history).
  - Deleted: `docs/architecture/ARCHITECTURE_PLAYBOOK.md` [V] (describes a missing layout); README links to `backend/src/features/cart/README.md` and `backend/src/features/school/README.md`, which do not exist [V].
- **Exit criteria.**
  1. Both apps build and the agreed suite is green (the result is the recorded baseline).
  2. Every register row has a recorded decision (or the default, stated as such) and a decide-by phase.
  3. The ADR set contains no contradiction with the settled facts.
  4. The docs index lists current ADRs only.
  5. The map exists with its tickets, and the owner has approved the batch.
- **Main risk.** Decision latency from one owner. **Mitigation:** batches of at most eight, each with a recommendation. A default with no objection counts as decided.

### P2a. Re-home every table, keep green (size M)

- **Goal.** Every existing table lives in its owning context's schema, with its shape unchanged except for the dropped cross-schema foreign keys. Both apps build and the suite is green. No new abstractions.
- **Decisions closed first.** CTX-1, DAT-1, MIG-1, MIG-3.
- **Work.**
  1. Write the table-to-context map from the current schema (52 tables [A]). Each table gets exactly one owner.
  2. Create the context folders as shells, with an `index.ts` that re-exports the functions they already have.
  3. Move each table file into its owner's schema, replacing the technical taxonomy in `db/src/schema/schemas.ts`.
  4. Drop the 19 cross-schema foreign keys [A]. The columns stay as plain ids.
  5. Fix the cross-schema writes and imports in place (§4.2).
  6. Fix imports in both apps and in `packages/*`. The 131 deep imports into the shared database package [A] are repointed to the owning schema module; P2b makes them fail if they reach further.
  7. Generate one baseline per schema from the re-homed files (MIG-1). Archive the 21 SQL files out of the run path. Delete the push path, so setup uses migrations only.
- **Migrated, kept, deleted.**
  - Moved: every table file to its owner's schema, including the school-engine tables (Postgres name `school_engine` → `school_lists`), the partner tables → `partners`, the address tables → `identity`, and the sales tables to the context that owns each table.
  - Changed: the partners write, the stock write and the identity→orders import, as §4.2 describes.
  - Deleted from the run path: the 21 migration files (archived); the push path.
  - Kept, unchanged: every feature's behaviour, routes and screens.
- **Exit criteria.**
  1. Both apps build and the agreed suite is green.
  2. Every table sits in exactly one context schema (a query against the catalogue matches the table map).
  3. No foreign key crosses a schema.
  4. No cross-schema write or import remains from the three named in §4.2 (grep test).
  5. One baseline per schema applies to an empty Postgres 16 container in CI.
  6. Setup runs migrations only; the push path is absent.
- **Main risk.** Mechanical moves break type imports silently, or a table lands in the wrong schema. **Mitigation:** the build and suite run after the move, and the table-to-context map is the checklist.
- **Size.** M.

### P2b. Spine and enforced boundaries (size M)

- **Goal.** The platform layer, the error model, the outbox, audit, timers and the enforcement all exist and fail on violations. Contexts expose only their indexes.
- **Decisions closed first.** DAT-2, TX-2, DOM-1 (enforced), DOM-2, MON-1 (built), APP-1, ERR-1, SEAM-2 (test), EVT-1, EVT-2, AUD-1, TST-1, TST-2, SEC-1 (baseline), CI-1.
- **Work.**
  1. Create the `platform` package. Its index exports only: `withTransaction`, `outbox.enqueue`, `audit.record`, timers, `media.put/get` (interface), `flags.get`.
  2. Port the transaction helper to `platform.withTransaction`. Port the outbox: enqueue in the caller's transaction, drain in the worker with `SKIP LOCKED`, schedule timers in the same runner.
  3. Build the audit writer in the same transaction (AUD-1), and the `Result` and typed-error helpers (ERR-1).
  4. Replace the remaining deep imports into context internals with index functions. Make the domain package zod-only and pure, with money in integer minor units (MON-1).
  5. Install the single architecture-test set (TST-2) and the schema-ownership and no-cross-FK checks (DAT-2). Configure the `Gate` to require them.
  6. Keep the Postgres integration harness.
  7. Before any Turborepo config change, read the bundled Turborepo docs (AGENTS.md).
- **Migrated, kept, deleted.**
  - Kept and ported: `packages/domain` (its money, rules and tests); the transaction helper (replaced by `platform.withTransaction`); the outbox factory (pattern); the Postgres test harness; the architecture rules that protect a boundary (ported into the one rule set).
  - Deleted: per-context architecture rules that the one rule set replaces; the seed truncation guard is replaced by an explicit seed flag; artefact directories that hold only ignored build output [V]; build output directories.
- **Exit criteria** (each a test or a CI check).
  1. Both apps build and the agreed suite is green.
  2. A seeded import of `orders` internals from `identity` fails TST-2; the baseline passes.
  3. A seeded cross-schema foreign key fails the CI data check.
  4. A seeded raw SQL statement that names another context's schema fails the check.
  5. The `platform` index exports exactly the list in §2.2 (grep test).
  6. Outbox race test: an enqueue in a rolled-back transaction leaves no row; a committed event is drained exactly once when two worker processes run.
  7. The domain package imports nothing but zod (test), and its money tests pass.
  8. The `Gate` check is required on develop.
- **Main risk.** Enforcement gaps: import rules miss data access, and data checks miss imports. **Mitigation:** both layers, plus seeded-violation fixtures that prove each check fails.
- **Size.** M.

### P3. Walking skeleton, deployed to staging (size M)

- **Goal.** The existing retail path runs end to end on the new foundation in a deployed environment. The rest of the shop keeps working on its re-homed data; it is not narrowed.
- **Decisions closed first.** ORD-2, ORD-3, CART-1, SEAM-1, ERR-1, TX-1 and INV-2 (built here), SM-1 (state prototype), ID-2 (staff only), GST-1 (minimal), FE-1, FE-2, I18N-1 (routes), SEO-1 (noindex), HOST-1 (staging rule), HOST-2, CI-1.
- **The six steps, frozen** (the acceptance test for the skeleton; the shop around them keeps working).
  1. Open one product, in Arabic and English.
  2. Add it to a client-held cart.
  3. Submit a guest COD order with a checkout key and quote digest.
  4. The order is accepted and a reference is shown. Acceptance writes no `inventory` row.
  5. Staff sign in, see the order, and confirm it. Confirmation reserves one unit in the same transaction.
  6. The outbox event reaches a logging consumer.
  Anything beyond these six waits for its phase.
- **Work.** Inventory: balances and `reserve(tx)`. Pricing: base price only, as today. Identity: staff session on the new module. Orders: acceptance and confirmation through the seam. Payments: none (COD amount only). Storefront: checkout moves to server modules; existing product and shop pages stay. Dashboard: order list and confirm action on the new session. Deploy to staging with synthetic data only.
- **Migrated, kept, deleted.**
  - Ported: the order-acceptance helper (its transaction is kept; reservation moves out of acceptance, per INV-2). The inventory update feature becomes `reserve(tx)`.
  - Kept unchanged: the full shop, the client cart provider (ADR-0011), and the storefront customer session (customers move in P5).
  - Replaced: the checkout routes become server modules, and the routes are deleted (no outside caller uses them).
  - Replaced: the staff path of the dashboard session moves onto the identity session module (ID-2).
  - Deleted: the old checkout and acceptance paths they replace, in this phase.
- **Exit criteria.**
  1. Both apps build and the agreed suite is green.
  2. The six steps pass as one end-to-end test against staging.
  3. Race test: two confirmations for the last unit; exactly one succeeds.
  4. Idempotency test: replay returns the original order; a changed payload is refused.
  5. Acceptance test: a DB diff shows no `inventory.*` change.
  6. Rollback test: the previous image is redeployed and passes the smoke test.
  7. Staging seed is flagged synthetic; a test refuses to start staging with unflagged data.
  8. The existing shop's browse path passes its smoke test in Arabic and English.
- **Main risk.** Scope creep. **Mitigation:** the six steps are frozen; any other work waits for its phase.
- **Size.** M.

### P4. Catalogue, inventory and pricing (size L)

- **Goal.** The three commerce contexts reach retail completeness: a full bilingual catalogue, packs, import, the stock ledger, and the pure pricing engine.
- **Decisions closed first.** CAT-1, CAT-2 (shape), CAT-3, CAT-4, INV-1, PRC-1 (engine), PRC-2, MON-2 (tie rule), SRCH-1, I18N-1 (digits reviewed). Tickets: catalogue variants and packs; Arabic and English search.
- **Work.**
  1. Catalogue CRUD for products, variants, categories, brands, tags, collections and banners; bilingual publish gate; import dry-run.
  2. Storefront product list, product page, search and filters in Arabic and English. The shop's data calls move to seam modules; the old query path is deleted in this phase.
  3. Dashboard catalogue screens moved onto the one action convention (SEAM-1).
  4. Inventory: warehouses, ledger, balances, adjustments with reason.
  5. Pricing engine: pure `quoteLines`, per-line offers, lowest eligible price, allocation by largest remainder (MON-2).
- **Migrated, kept, deleted.**
  - Consolidated: the catalogue product service and its admin files become one catalogue command module (rules kept).
  - Consolidated: the two search paths become one SQL path behind the search port (SRCH-1).
  - Deleted unless a caller is found: the fuzzy-search feature (callers not yet checked [N]).
  - Deleted: catalogue review features (reviews out of scope; the review write path does not exist [A]).
  - Deleted: the unused discount-rule table and its mapper (no writer or reader [A]).
  - Moved: the list-offer table into `pricing` (re-homed in P2a). Behaviour unchanged until P8.
  - Ported: the inventory package (kept); the stock-reservation queries split, with reservation logic in inventory.
  - Replaced: the dashboard product and inventory actions, and the storefront shop's data calls, become seam modules.
- **Exit criteria.**
  1. Both apps build and the agreed suite is green.
  2. Import fixtures: create, update, unchanged and invalid rows give the expected diff; one invalid row refuses the file.
  3. Search fixtures in Arabic and English, including alef variants, ta marbuta, diacritics, Arabic-Indic digits and mixed script.
  4. Property tests for pricing: the lowest eligible unit price wins; allocations sum exactly to totals.
  5. Property test for availability: never negative; equals sum of max(0, on hand − reserved).
  6. Pack test: a 12-unit pack decrements 12 base units.
  7. Grep test: deleted paths are absent.
  8. End-to-end: browse in Arabic and English.
- **Main risk.** Arabic search quality is unverified [U]. **Mitigation:** search behind a port, a fixture corpus of 30 queries, and an engine only on measured failure.
- **Size.** L.

### P5. Identity and access (size M)

- **Goal.** Customers, staff and partner members are separate principals in one context, with one session module and one authorization function.
- **Decisions closed first.** ID-1, ID-2 (customers), ID-3, ID-4, SEAM-2 (full), AUD-1 (scope), NOT-1 (reset-mail provider, per HOST-1), SEC-1, GST-1 (customer side).
- **Work.** Customer accounts on the identity session module. Addresses. Password reset by single-use expiring link, generic response, rate limited. Staff accounts with the static matrix. Account created after an order, through an identity command called by orders. Remove admin-style screens from the customer account.
- **Migrated, kept, deleted.**
  - Done in P2a: the identity→orders import is gone; the tables are re-homed.
  - Kept: the authentication helpers (hashing parameters per ID-3); the admin-users helpers (roles per ID-4).
  - Replaced: the storefront session module becomes a cookie adapter over the identity module (the dashboard adapter already exists from P3).
  - Deleted: the old session manager once its last caller is gone; the payment-method table and the role tables; the guest-principal table (GST-1).
- **Exit criteria.**
  1. Both apps build and the agreed suite is green.
  2. Login, logout and reset: end-to-end.
  3. Revocation test: a removed role takes effect on the next request.
  4. Enumeration test: every exported action in both apps is wrapped.
  5. Architecture test: `identity` imports nothing from another context.
  6. Hashing test: the configured parameters match ID-3.
  7. Reset link is single-use and expires; the response does not reveal whether an account exists.
  8. The customer account area has no admin-style screens (end-to-end check).
- **Main risk.** Reset-email deliverability and a provider that processes data. **Mitigation:** the provider waits for HOST-1; staging logs mail instead of sending it.
- **Size.** M.

### P6. Orders, payments and fulfilment (size L)

- **Goal.** The full retail order lifecycle: multi-list-ready lines, the state machines, cash on delivery with manual transfers behind a flag, the calling-hours clock, delivery coverage and fees, guest tracking, notifications, and evidence storage.
- **Decisions closed first.** ORD-1 (full), SM-1, SM-2, SM-3, PAY-1 to PAY-4, DEL-1 to DEL-3, CLK-1, GST-1, GST-2, MON-3 (tax fields), INV-3, MED-1, NOT-1, AUD-1 (full), EVT-2 (timers). Tickets: payment methods and ledger; delivery coverage and fee model; order, payment and fulfilment state machines.
- **Work.**
  1. Full acceptance with quote, idempotency and outbox; lines carry source and list version (empty until P8).
  2. Lifecycle commands with the transition table; confirmation call deadlines through the clock.
  3. Payment ledger, customer report, verification, unmatched pool. Orders keeps a payment view fed by `payment.*` events, so the dispatch gate reads a local copy.
  4. Delivery coverage tree and fee table with approval; shipment record.
  5. Guest tracking link and resend limits; order emails once per status.
  6. Evidence storage with re-encode, scan and retention timers.
  7. Storefront single-page checkout, replacing the P3 form, and the tracking page; dashboard orders, payments, unmatched and delivery administration.
- **Migrated, kept, deleted.**
  - Kept and extended: the order-acceptance helper (full acceptance).
  - Rewritten: the order-status-changes helper becomes one orders command against the transition table.
  - Narrowed: the payment-method constants remove the card option until PAY-4.
  - Deleted: the flat shipping-fee constant, replaced by the fee table.
  - Replaced: the free-text tracking number becomes a shipment record.
  - Kept, moved: the guest-access helpers and the guest-access outbox handler move into orders.
  - Deleted: the notification event service (no callers [A]).
  - Replaced: the Resend email service becomes a `Mailer` adapter; its placeholder key fallback goes.
  - Kept: the six email templates.
  - Replaced: the guest-access routes become server modules, and the routes are deleted.
  - Ported: the guest order, order lookup and my-account order pages.
- **Exit criteria.**
  1. Both apps build and the agreed suite is green.
  2. Transition table is exhaustive (`satisfies Record`); illegal transitions are refused.
  3. A customer report never changes payment status (property test).
  4. Dispatch gate: a digital-payment order cannot be dispatched before verified receipt.
  5. Overpayment and underpayment cases match the product requirements.
  6. Unmatched receipts reach refund-eligibility after the configured period (timer test).
  7. Clock property tests: Sat–Thu, 10:00–20:00 Cairo, no Friday, across a daylight-saving change.
  8. Guest token tests: reissue invalidates the old link; expiry; neutral responses; resend limits.
  9. Each order email is sent at most once per status.
  10. End-to-end: guest COD order, staff call confirmation, cancellation with reason, reopen.
  11. The manual-transfer flag is off by default (test).
- **Main risk.** Manual verification load, and undefined rules (holidays, clock basis, refund steps). **Mitigation:** the default clock (CLK-1); transfers behind a flag; an overdue queue and an ops runbook.
- **Size.** L.

### P7. Retail launch hardening and launch (size M)

- **Goal.** Retail goes live on production hosting with the operational basics in place.
- **Decisions closed first.** HOST-1 (production answer from counsel), SEC-2, SEC-1 (review), OBS-1, OBS-2, BAK-1, MIG-2, CACHE-1, SEO-1 (indexing on), CI-1.
- **Work.**
  1. Production hosting per HOST-1; secrets in the host's secret store.
  2. Dashboards and burn-rate alerts; business alerts for confirmation backlog and overdue payments.
  3. Monthly restore drill, timed, run once before launch.
  4. Load test at staging against the product-requirement targets, with synthetic data.
  5. Security review: the authorization matrix, rate limits, uploads.
  6. Accessibility check at WCAG 2.2 AA on home, product, checkout and tracking.
  7. Four content pages (about, delivery, returns, privacy). The returns page states the default: no self-service returns; contact FindEg. The privacy page states the account-deletion default.
  8. Runbooks: confirmation queue, overdue payments, unmatched receipts, cancellations.
  9. Go-live checklist, including the production certification prerequisites in the open issue (see §7).
- **Migrated, kept, deleted.**
  - Simplified: the CI jobs workflow (tier logic trimmed; the policy scripts kept per ADR-0015).
  - Gap: the production-readiness runbook cited by the open certification issue is missing from the repo [V]. Write the runbook as new content, or record the gap.
  - Kept: the release operations notes (0.x until production launch).
- **Exit criteria.**
  1. Both apps build and the agreed suite is green.
  2. Restore drill completes within the RTO default.
  3. Load test at staging meets the p95 targets with synthetic data.
  4. Security review checklist signed off.
  5. Accessibility checks pass on the four pages.
  6. Go-live checklist signed, and each production certification prerequisite is either met or replaced by an owner-approved equivalent, recorded in an ADR.
- **Main risk.** The certification gate requires independent required reviewers. A solo owner cannot be an independent reviewer. **Mitigation:** the owner decides, before P7 starts, which gate is satisfiable and how the exception is recorded. This is the one place where P7 can stall on a people question, not a technical one.
- **Size.** M. **Retail launch ends here.**

### P8. Schools and partners (extension, size L)

- **Goal.** School lists, partner memberships and the partner sales view, reshaped onto their contexts without touching retail.
- **Decisions closed first.** ORD-1 (fill list references), PRC-1 (school offers), CAT-2 (matching), SCH-1, SCH-2, PRT-1, RPT-1, ID-1. Staff authoring at launch (default); school self-service out of scope (default).
- **Work.**
  1. School-lists context: profiles, lists, versions, slots, public codes, directory search.
  2. Per-line school offers and the list-level macro in pricing.
  3. Exact and specification matching for substitutions.
  4. Cart grouping and notices.
  5. Partners context: memberships, invitations, monthly partner sales report.
  6. Multi-list orders fill list references on lines.
- **Migrated, kept, deleted.**
  - Kept (rules): the school lifecycle and directory rules; the public-code helpers.
  - Done in P2a: the school-engine and partner tables are in their new schemas. P8 reshapes them.
  - Replaced: the old school and partner query paths are deleted when the contexts take over.
  - Ported: the school list and partner storefront pages.
  - Kept: the list-selection module (ADR-0011).
  - Kept: the invitation digest helpers; the partner report and attributed-order readers, reading through an orders query.
  - Not built: partner rewards and settlement ([ADR-0013](../adr/0013-partner-rewards-deferred-to-attributed-order-reads.md)).
- **Exit criteria.**
  1. Both apps build and the agreed suite is green.
  2. Version immutability: a published version never changes.
  3. Slot replacement archives the predecessor in one step.
  4. Unpublish removes school prices at once; republish never restores them to old cart lines.
  5. Public list URL resolves to the latest published version.
  6. Directory search by name and filters.
  7. Multi-list order end-to-end: two lists plus retail lines produce one order with lines attributed to lists.
  8. Partner report: rows under the threshold folded; cancelled and refunded excluded (test).
  9. Type-level test: the partner report type contains no customer identifier.
  10. Membership invariant: an active partner keeps at least one active administrator.
- **Main risk.** The school model is still being defined. **Mitigation:** P8 opens with its own short batch, and the defaults in §3 apply only if the owner does not object.
- **Size.** L. Schools are an extension: nothing in P8 gates retail.

---

## 5. Requirement trace

| # | Requirement area | Register IDs | Built in |
|---|---|---|---|
| 1 | One mixed order, per-line attribution, one shipment | ORD-1, CART-1, TX-2 | P3 (model), P6 (lines), P8 (list refs) |
| 2 | Pricing with time-limited school offers and lowest price | PRC-1, ORD-3, MON-2 | P4 (engine), P8 (school offers) |
| 3 | Payment as a separate state machine, manual verification | SM-2, PAY-1, PAY-2, PAY-3 | P6 |
| 4 | Calling-hours clock | CLK-1, EVT-2 | P6 |
| 5 | Two-phase order: acceptance without stock, confirmation with stock | TX-1, INV-2, INV-3, ORD-3 | P3 (skeleton), P6 (full) |
| 6 | Guest tracking by secure link, channel switch, expiry, resend limits | GST-1, GST-2, ID-2 | P3 (minimal), P6 |
| 7 | Governed delivery coverage, per-city fee, approval, snapshots | DEL-1, DEL-2, DEL-3 | P6 |
| 8 | Versioned school lists with a permanent URL | SCH-1, SCH-2, CAT-2 | P8 |
| 9 | Bilingual routing and content, RTL | I18N-1, CAT-3, FE-2 | P3 (routes), P4 (content), P7 (SEO) |
| 10 | Staff roles, approvals, audit | ID-1, ID-4, SEAM-2, AUD-1, DEL-2 | P2b (mechanism), P5 (roles), P6 (approvals) |
| 11 | Private evidence storage and lifecycle | MED-1, PAY-2 | P6 |
| 12 | Refund, cancellation and reopen as workflows | SM-3, PAY-2, PAY-3 | P6 |

**Conflicts between the product requirements and the repository's business docs.** Each disagreement is resolved in the register row it touches (for example CTX-1, INV-2, PAY-1, DEL-1, PRC-1, SCH-1, GST-2, ORD-1, SM-2, SM-3, PAY-3, OBS-2). The rule applied: the later-dated source governs, unless the owner settled the point (DOC-2). The line-by-line list is kept in private notes.

---

## 6. What we deliberately do not do, and triggers to revisit

| Not doing | Why now | Trigger to revisit |
|---|---|---|
| Microservices, or a database per context | One transaction across order, stock and payment is the core invariant | A context needs independent scaling or a separate team |
| Separate repositories per context | One developer pays for every cross-repo change | A second product or second maintainer consumes a package |
| Strangler or dual-run | No live data (settled) | Never for this effort; a live system would need it |
| A fresh repository | Settled 2026-12-26 | Owner redraws the destination |
| Adopting Medusa, Saleor or Shopify | Domain ownership rule; lock-in; no spike run | Phase P4 has not met its exit criteria 8 calendar weeks after its start; then run the two-week spike the commerce practices note proposes |
| Event-sourced orders | Adds machinery without a stated need | An audit or dispute needs a history no event row can give |
| Card or digital gateway at launch | Non-goal in the product requirements; provider not chosen | Owner picks a provider and counsel clears it; PAY-4 hook already exists |
| SMS or one-time-code login | Not in the launch requirements | Fraud metrics justify it |
| A dedicated search engine | Postgres trigram is behind a port (SRCH-1) | Measured relevance failure on real queries |
| Server-held cart | ADR-0011; no measured need | Cross-device carts become a requirement |
| Typed RPC or a public API | No third client | A mobile app or partner integration needs one (SEAM-1 changes then) |
| An external job queue | Own runner on platform tables suffices (EVT-2) | Fan-out or ordering needs a library, or more than one worker host |
| A permission engine | Static matrix suffices (ID-4) | Roles multiply or attribute rules become common |
| A hosted auth provider | Server-side sessions own the revocation rule (ID-2) | A social login is required |
| A new design system | Cheap swap comes from the wrapper (FE-2) | A second design system is actually adopted |
| Courier API integration | Manual shipment record (DEL-1) | Volume makes manual dispatch the bottleneck |
| Automated supplier integration | Non-goal in the product requirements | Supplier volume justifies it |
| Customer reviews | Out of launch scope; write path absent | Owner brings reviews into scope |
| Partner rewards, settlement, payouts | ADR-0006 and ADR-0009 superseded by ADR-0013; owner deferred | Owner signs a settlement model and counsel reviews it |
| Returns policy automation | Owner has not defined a returns policy; defaults apply | Owner defines the policy |
| Multi-currency or multi-country delivery | Not in any source | Owner adds a market |
| Cross-schema foreign keys or writes, kept as temporary exceptions | Forbidden by DAT-1 and TX-2; no allowlist | Never; each one is fixed in P2a |

---

## 7. Risks

### 7.1 The known failure: boundaries rebuilt four times, never shipped

Each rebuild moved the import graph and left the data graph alone. The shared database package and the cross-schema foreign keys were never touched, so every rebuild met the same seam. Six mechanisms make this attempt different. Each is a **mechanism** that fails when skipped, not an intention.

1. **The data graph moves first, and a check fails if it stays put.** Phase 2a moves every table into its schema; phase 2b adds the schema-ownership check and the no-cross-FK check to the `Gate`.
2. **No ratchets and no transitional allowlists.** A ratchet that only shrinks lets "later" stay forever. The three cross-schema exceptions are fixed in P2a, not listed.
3. **Every decision has an ID, a decide-by phase, and a test that proves it.** A phase cannot start while a decision it depends on is open.
4. **The walking skeleton forces the real path to exist early.** The acceptance transaction, the reservation race and the outbox run in staging in phase 3.
5. **One architecture per context at any time.** Once a context cuts over, the old module is out of the build graph.
6. **Scope discipline is written down.** The six skeleton steps are frozen; the shop keeps working around them; unclear areas have defaults and sit in the out-of-scope list, so nothing waits on an open gap.

What this does not fix: the owner is the bottleneck for decisions, and the checks can be defeated by a bad test. Mitigations are batches of at most eight, and a seeded-violation fixture for every check.

### 7.2 Other risks

| Risk | Likelihood / impact | Mitigation |
|---|---|---|
| Personal data stored before counsel answers | Medium / High | Synthetic data only in staging; no real customer data stored until counsel answers (HOST-1) |
| Transactional email or SMS provider that processes data abroad | Medium / Medium | Provider chosen with HOST-1; mail behind a port |
| VAT rate and fee treatment unknown; wrong totals | High / High | The rate comes from the accountant; allocation property tests; fixture of 20 worked examples |
| Under INV-2 = confirmation, orders accepted but unfulfillable at confirmation | Medium / Medium | Advisory availability at acceptance; supplier check before confirmation; Ops queue and customer notice |
| Arabic search quality worse than expected | Medium / Medium | Search port; fixture corpus; engine only on measured failure |
| Eight contexts is too much structure for one developer | Medium / Medium | Each context is a folder with an index, contracts and migrations. Merge a context that has one table and no rules |
| No cross-schema FK causes orphans | Medium / Medium | Reference checks in write paths; reconciliation timer; tests on every cross-context command |
| Manual payment verification overloads Operations | Medium / High | Transfers behind a flag; overdue queue; Ops runbook |
| The current suite does not pass, so "keep" verdicts are wrong | Unknown / Medium | The suite-baseline ticket runs it before any keep verdict is recorded [N] |
| Re-homing breaks a feature nobody tests | Medium / High | P2a's exit criterion is the full suite plus a green build; the shop smoke test in P3 |
| Solo capacity across three L phases | High / High | Each phase has a demo and executable exit criteria; agents take mechanical cutovers, the owner takes decisions |
| The launch certification gate needs independent reviewers | High / High | The owner decides before P7 which gate is met and how any exception is recorded |
| Hosting choice costs more or is slower | Medium / Medium | Containers and managed Postgres keep a move to configuration |
| Partner school model keeps moving after launch | Medium / Low | Retail is not gated by P8; P8 opens with its own defaults batch |

---

## 8. Weak spots and what was checked

**Checked in the repo at e149bb2a5 [V].** The cross-context import at `packages/identity/src/features/accounts/helpers.ts:14`; the acceptance transaction at `packages/orders/src/features/order-acceptance/helpers.ts:174`; the reservation functions in `db/src/queries/inventory/stock-reservations.ts`; the schema declarations in `db/src/schema/schemas.ts`; the 21 ADRs and 21 migration files; the partners write at `db/src/queries/partners/index.ts:296`; the flat 50 EGP in `docs/business/checkout-and-orders.md` and `docs/business/system-specifications.md`; the VAT question in `docs/business/checkout-and-orders.md`.

**Found missing [V].** The production-readiness runbook cited by the open certification issue; `backend/src/features/cart` and `backend/src/features/school`, which the root README links; a VAT rate of any kind (no source in the repository has one).

**Not verified.**
- Counts from the audit are not re-counted here: 52 tables, 19 cross-schema foreign keys, 131 deep imports [A].
- What `identity/accounts/helpers.ts:14` does and who depends on it; the move into orders is an inference until P2a reads it [I].
- Tests, type-check, lint and build were not run in the planning pass [A]. Every "keep" verdict depends on the suite-baseline ticket.
- Data-hosting requirements for each option: counsel to confirm (see the counsel ticket).
- E-receipt rules for B2C sales: not verified; the accountant confirms.
- Arabic full-text stemming in current PostgreSQL [U].
- Payment-provider coverage and effort for any option [U].
- Retention periods for customer and order data: none is set in this plan.
- Holiday calendar for call deadlines: none supplied.
- Whether the notification-event service or the fuzzy search has dynamic callers [N].

**Judgment calls, to be reviewed.** Western digits for prices (I18N-1); proposed RPO 15 minutes and RTO 4 hours (BAK-1); the per-line offer model with a list macro (PRC-1); the eight-context split (CTX-1); splitting P2 in two with letters rather than renumbering the phases; dropping the cross-schema foreign keys in P2a as the one shape change (§1, item 6).

**Where the evidence is thin.** Search (SRCH-1) rests on snippets. Media scanning (MED-1) is not decided. Counsel's answers are the largest single unknown in this plan.
