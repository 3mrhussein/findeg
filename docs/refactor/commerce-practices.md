# E-commerce architecture practices: gap brief for the FindEg redesign

Research date: 2026-12-26. Audited at commit `e149bb2a5`. Scope: the 14 gaps not covered by the earlier strategic options note (kept in private notes). Context: pre-launch, one owner-developer plus AI agents, Arabic and English with right-to-left layout, cash on delivery and manual transfers at launch, digital gateways later, school supply lists.

Companion pages: [refactor plan](plan.md) · [wiki index](../../wiki/index.md).

**Evidence labels**
- **[opened]**: the page was read (directly or via a fetch) and is quoted or paraphrased.
- **[snippet]**: only a search result summary was seen. A lead to verify, not evidence.
- **[vendor]**: the source is the seller of the product being discussed.
- **[judgment]**: a recommendation or general knowledge with no source checked here.

Product-requirement references ("R…") point to the product requirements kept in private notes.

---

## 0. Map of the gaps and when each must be decided

```mermaid
flowchart TD
    A[Before first table is written] --> A1[1 Order model and snapshots]
    A --> A2[2 Money, VAT, rounding, refunds]
    A --> A3[3 Catalogue: SKU, pack, locale]
    A --> A4[6 Payment ledger shape]
    A --> A5[10 Where personal data lives: counsel]
    A --> A6[12 Walking skeleton, first slice]
    B[Before first feature] --> B1[4 Inventory reservation model]
    B --> B2[8 Outbox and idempotency]
    B --> B3[5 Arabic search approach]
    B --> B4[7 Delivery zones, courier stance]
    B --> B5[10 Auth, guest tokens, audit]
    C[Before launch] --> C1[9 URLs for SEO, caching rules]
    C --> C2[11 SLOs, backup restore, release safety]
    C --> C3[10 Abuse limits on COD]
    D[Can wait] --> D1[13 Re-check platform only if launch slips]
    D --> D2[14 Split repos only at a trigger]
    D --> D3[5 Dedicated search engine, only if measured need]
```

**Biggest finding:** hosting location for personal data is now a real constraint. Counsel must confirm the requirements for each hosting option before real customer data is stored. Until then, staging uses synthetic data only (owner-approved, 2026-12-30). That affects every hosting option in §10.

---

## 1. Order model

| Field | Content |
|---|---|
| **Decision** | How order lifecycle, payment, fulfilment and delivery relate. What an order snapshots. How placement is made idempotent. How edits and cancellation work. |
| **Options** | (a) One status enum for everything. (b) Separate state machines per concern (order lifecycle, payment, fulfilment and delivery, confirmation), joined by an explicit transition table. (c) Event-sourced order. |
| **Recommendation** | **(b).** The product requirements already need this: R46 keeps payment status independent of order status; R54a–d derives four customer milestones from several internal states. Model each machine as a table of allowed transitions, with a guard function per transition. Treat customer milestones as a derived view, not a stored field. **Snapshot at placement** every value that could later change: line unit price (gross), discount allocations, tax per line, delivery fee and city, contact, address, terms and privacy versions, and which payment-instruction version was shown. Use a **client-generated checkout key** (one per checkout attempt) with a unique constraint on (customer or guest session, key) that stores the first response. Keep order references from a database sequence, not from the key. For amendments, use **versioned edits** (new version row, reason, actor, before and after) and never update a placed line in place. Cancellation is a terminal state with its own reason code (R54d). |
| **Cost to change later** | High. Snapshot columns and state history are hard to retrofit once orders exist. |
| **Decide by** | Before the first table is written. |
| **Sources** | Stripe, idempotent requests **[opened]**: keys are removed "after they're at least 24 hours old"; a reused key with different parameters "errors"; for v1, the saved response includes 500s. https://docs.stripe.com/api/idempotent_requests . Medusa, order versioning **[opened]**: line items keep "the price at the time of purchase"; each confirmed change bumps the order version. https://docs.medusajs.com/resources/commerce-modules/order/order-versioning/index.html.md . Product requirements R29, R32, R46, R54 **[opened, private notes]**. |

---

## 2. Money, VAT, rounding, promotions and refunds

| Field | Content |
|---|---|
| **Decision** | Whether prices are gross (VAT-inclusive) or net. How discounts are allocated to lines. How tax is rounded. How partial refunds are computed. |
| **Options** | (a) Store net, add VAT at display. (b) Store gross (the repository's business docs say prices include VAT), derive net and tax per line. (c) Round tax per invoice total versus per line. |
| **Recommendation** | **(b) gross storage, per-line tax derived at placement.** Keep integer minor units (piasters). Allocate order-level discounts to lines using **largest-remainder** allocation so the line amounts sum exactly to the order total. Store the allocation at placement. Refunds then use the stored per-line allocation: a partial refund takes the line's net and tax share and records it as a refund against that line. Refunds must never exceed the paid share. Stripe's documented approach is consistent with this: discounts are applied before tax, and refunds split into net and tax "in proportion to the refunded amount" **[opened]**. Stripe also offers rounding at line level or invoice level, and notes that automatic tax sums first and rounds afterwards **[opened]**. Choose one rule and write it into a test table. **Promotion stacking:** write an explicit precedence table (for example: one school offer per line, plus at most one order-level promotion, which is not stackable with another order-level promotion). Evaluate it in a pure function. Record the result on each line. **Delivery fee:** whether VAT applies to it is not verified; the accountant decides. |
| **Cost to change later** | High. Once invoices or e-receipts exist, a rounding change alters historic totals. |
| **Decide by** | Before the first table. The rounding rule and the VAT treatment need the accountant's sign-off. **Not verified here.** |
| **Sources** | Stripe, refunds and tax **[opened]**: https://docs.stripe.com/tax/invoicing/refunds . Stripe, tax rates and rounding **[opened]**: https://docs.stripe.com/billing/taxes/tax-rates (no explicit allocation method for rounded tax back to lines). Electronic receipt rules for business and consumer sales: not verified here; the accountant confirms the current requirements before tax fields are finalised. |

---

## 3. Catalogue: product, variant, attributes, packs, import, Arabic and English

| Field | Content |
|---|---|
| **Decision** | The sellable unit. How units and packs are modelled. How bulk import works. How bilingual content is stored. |
| **Options** | (a) Flat SKU table. (b) Product → variant (SKU), with attributes on the product and variant-specific attributes creating variants. (c) A generic product-information system with attribute EAV tables. |
| **Recommendation** | **(b), with typed domain attributes, not EAV.** Saleor's documented model is product → variant, where the variant is the only thing stock and cart operate on, and product-level attributes are shared across variants **[snippet, not opened]**. For stationery: a variant is a sellable pack (for example "box of 12" or "single"). Each variant has a **base-unit quantity** (for example 12), so stock is held in base units and a pack sale decrements 12. This avoids two stock counts for the same pen. **Bulk import:** CSV or XLSX, with a dry run that produces a diff (create, update, unchanged, invalid), then commit in one transaction per batch. Key by SKU, which must be stable and never reused. **Arabic and English:** store per-locale fields in a translation table keyed by (product, locale), with a publish check that requires both locales before a product is visible. Do not auto-translate. Slugs are per locale. Use the same locale rules for school list display names. |
| **Cost to change later** | Medium for attributes; **high for SKU and pack identity**. Orders reference variant ids; changing the pack model after orders means remapping. |
| **Decide by** | Before the first table. |
| **Sources** | Saleor docs **[snippet, not opened]**: https://docs.saleor.io/developer/products . Pack conversion and the import approach are **[judgment]**. |

---

## 4. Inventory: reserve versus decrement, oversell, procure after order

| Field | Content |
|---|---|
| **Decision** | When stock is held. Whether to oversell. How supplier procurement interacts with owned stock. |
| **Options** | (a) Decrement on add-to-cart. (b) Reserve at checkout with expiry, decrement at fulfilment. (c) Reserve at confirmation, decrement on dispatch. |
| **Recommendation** | **(c).** The product requirements already specify it: R51 reserves owned stock at successful confirmation, and supplier procurement starts only after confirmation and verified payment. So: no cart holds. Model stock as an **append-only movement ledger** (receive, reserve, release, ship, adjust, with reason and actor). Derive `on_hand` and `available = on_hand − reserved`, which is the split commercetools documents **[opened]**: "the available stock, which is the stock on hand minus the reserved stock." Their documented flow commits reservations at order creation and reduces on-hand stock **[opened]**. Use a per-SKU **backorder flag** for supplier-sourced items, so oversell is an explicit, per-SKU policy and not an accident. The supplier-availability check (R50) becomes a staff step with its own state, not a stock formula. |
| **Cost to change later** | Medium. Ledger-based stock is cheap to start and expensive to convert from a mutable counter after history exists. |
| **Decide by** | Before the first feature that touches stock. |
| **Sources** | commercetools, inventory overview **[opened, vendor]**: https://docs.commercetools.com/api/inventory-overview . Reservation behaviour of other platforms: official pages not found; **unverified, do not rely on it.** Medusa inventory module **[snippet, not opened]**. |

---

## 5. Arabic and English search: Postgres or a dedicated engine

| Field | Content |
|---|---|
| **Decision** | What serves product and school-list search at launch. |
| **Options** | (a) Postgres full-text search with a custom Arabic configuration. (b) Postgres trigram plus app-side normalisation. (c) A dedicated engine (Meilisearch, Typesense, OpenSearch). |
| **Recommendation** | **(b) at launch, behind a search port.** Normalise Arabic in application code before indexing and querying: remove diacritics, unify alef variants, normalise ta marbuta and ya, convert digits. Store the result in a `search_text` column with a trigram index. Postgres's built-in Arabic stemming is poor. A 2025 blog **[snippet, not opened]** reports that the default Snowball setup truncates words wrongly, and that a Hunspell dictionary is the workaround. Option (c) is credible. Meilisearch's docs **[opened]** list Arabic article segmentation, digit conversion and nonspacing-mark removal, and suggest one index per language or localised attributes. Move to (c) only if measured relevance on real queries is poor. A search port makes that a contained change. |
| **Cost to change later** | Low if behind a port. Medium if search queries leak into components. |
| **Decide by** | Before the storefront search feature. |
| **Sources** | Meilisearch, language **[opened, vendor]**: https://meilisearch.com/docs/resources/help/language . Postgres Arabic stemming **[snippet, not opened]**. The "no bundled Arabic Snowball stemmer" claim is **[judgment]** and unverified; check PostgreSQL's text-search documentation. |

---

## 6. Payments: cash on delivery reconciliation, manual proof, webhooks, ledger

| Field | Content |
|---|---|
| **Decision** | How payments are recorded. How manual transfers are verified. What the ledger looks like. How gateways plug in later. |
| **Options** | (a) Payment status as a field on the order. (b) An append-only payment-event ledger, with status derived from events. (c) Use a gateway's status as the source of truth. |
| **Recommendation** | **(b) from day one.** The launch has no gateway: cash on delivery, and manual transfers with a customer-reported payment and staff verification (R40–R48). Model events: `customer_reported`, `verified_received`, `cod_collected`, `refund_issued`, `excess_detected`, `unmatched_received`, `unmatched_refunded`. Payment status is a derived view. R45 requires independent staff verification, so no customer-supplied image can move status. For unmatched transfers, the ledger needs a first-class "unmatched" state with no order attached. **Gateways later:** verify the webhook signature (HMAC) on every callback, deduplicate on the provider's transaction id, and write the event through the outbox. The Paymob documentation index **[opened]** lists HMAC pages for transaction callbacks and card-token callbacks. It shows no entry for cash on delivery, instant transfer or manual-proof flows. Its index is titles only, so the pages themselves were not read. **Egyptian payment rails:** instant payment networks, cash-reference rails and card and wallet gateways are leads **[snippet, not opened]**, and none was checked against official documentation. |
| **Cost to change later** | High if the ledger is skipped. Adding a ledger after launch means reconstructing history from order fields. |
| **Decide by** | Before the first table. Gateway choice can wait for the digital-payment phase. |
| **Sources** | Product requirements R36–R48e, R54c **[opened, private notes]**. Paymob docs index **[opened]**: https://developers.paymob.com/paymob-docs/llms.txt . Other sources **[snippet, not opened]**. |

---

## 7. Delivery zones, courier integration, phone confirmation

| Field | Content |
|---|---|
| **Decision** | How delivery coverage and fees are modelled. Whether to integrate a courier at launch. How phone confirmation is scheduled. |
| **Options** | (a) Courier API integration at launch. (b) Manual dispatch with a shipment record that can later be linked to a courier. (c) Full courier-managed cash on delivery. |
| **Recommendation** | **(b).** Model `Shipment` with courier name and tracking number as free text, and the cash-on-delivery amount per shipment. The integration can come later without a schema change. Delivery coverage is the governorate → city → district tree, with a city fee snapshotted at order time (R23–R29). Keep the >25% fee-change approval rule as a domain rule, not a UI check. **Courier evidence is thin.** Courier shipping APIs were seen only as snippets **[snippet, not opened]**. Do not design against any courier without reading its official documentation. **Confirmation calls:** model the calling-hours window (Sat–Thu, 10:00–20:00 Cairo time, no Friday, R49b) as a pure function that takes the clock as an argument. Count the 48-hour window in calling hours only (R49e). This is a clean fit for a durable job queue with a scheduled "next window" time. |
| **Cost to change later** | Low for courier (shipment record). Medium for fee model if snapshots are missing. |
| **Decide by** | Delivery model before first checkout. Courier integration can wait until volume justifies it. |
| **Sources** | Product requirements R23–R29c-1, R49–R49e **[opened, private notes]**. Courier APIs **[snippet, not opened]**. |

---

## 8. Events, outbox and idempotency in a modular monolith

| Field | Content |
|---|---|
| **Decision** | How cross-module side effects (messages, email, stock follow-ups, audit fan-out) happen reliably. |
| **Options** | (a) Synchronous in-process calls after commit. (b) A transactional outbox table, drained by a worker in the same deployable. (c) An external broker. |
| **Recommendation** | **(b).** The earlier strategic note already covers the outbox and Postgres-backed queues. The practices to add: (1) every event carries a stable id derived from the business fact (for example `order:{id}:confirmed:v{n}`); (2) each consumer records processed event ids in the same transaction as its effect; (3) a retry budget with backoff and a dead-letter state that staff can see; (4) payloads are versioned by a `schemaVersion` field; (5) the rule that missed confirmation calls send no customer message (R49c) is enforced by the consumer, not the caller. Stripe's documented rule is that a retry with the same key returns the saved response **[opened]**, which is the same pattern applied to commands. |
| **Cost to change later** | Low if built on day one; medium if events are retrofitted into direct calls. |
| **Decide by** | Before the first feature that sends a message or touches stock. |
| **Sources** | Earlier strategic note (private notes). Stripe idempotency **[opened]**: https://docs.stripe.com/api/idempotent_requests . |

---

## 9. Media, SEO and caching

| Field | Content |
|---|---|
| **Decision** | URL scheme for locales. Caching rules for catalogue versus transactional pages. Image pipeline. |
| **Options** | (a) Locale in the path (`/ar/…`, `/en/…`) with hreflang. (b) Locale in a cookie or query string. (c) Subdomains. |
| **Recommendation** | **(a).** The product requirements already require `/ar/…` and `/en/…`. Emit `hreflang` alternates in both locales, one sitemap per locale, and a canonical per page. **Caching:** cache public catalogue and school pages with tag-based revalidation on publish. Never cache cart, checkout, tracking or payment-instruction pages. Those are per-order or per-session. **Images:** the private-storage path for payment evidence is already in the product requirements. For product images, use a public bucket with immutable hashed filenames. Re-encode uploads, which also strips metadata. **URL scheme is expensive to change once indexed.** |
| **Cost to change later** | High for URLs (SEO and links). Low for caching rules. |
| **Decide by** | Before launch. The URL scheme must be fixed before the first public page is indexed. |
| **Sources** | Product requirements, locale URLs and privacy and security non-functional requirements **[opened, private notes]**. hreflang and caching guidance are **[judgment]**; not checked against search-engine documentation in this brief. |

---

## 10. Security, privacy, audit, staff permissions, guest access, abuse controls

| Field | Content |
|---|---|
| **Decision** | Where personal data is hosted and which requirements apply. Guest-order access, staff permissions, audit trail, and abuse controls for cash on delivery. |
| **Options for hosting** | (a) Non-local regions of commercial cloud providers. (b) Local hosting, if it meets the need. (c) Foreign hosting with any required authorisation obtained. |
| **Recommendation** | **Get counsel's advice before choosing a hosting region.** Until counsel confirms, no real customer data is stored, and staging uses synthetic data only (owner-approved, 2026-12-30). Counsel to confirm which requirements apply to each option, the breach-response duties, and retention periods. The concrete practices, whatever counsel says: minimise what is collected; keep a record of processing; per-order immutable snapshots (already in the product requirements); a breach-response runbook. **Guest access (R54):** store a non-reversible form of each tracking token; one active token per order (R54h); neutral responses for all mismatches (R54i); rate limits per order, per IP and per phone (R54j). **Staff permissions:** the single `can(principal, action, resource)` function, plus an append-only audit table written in the same transaction as the change. **Abuse controls for cash on delivery:** the product requirements deliberately have no SMS one-time code at checkout (R35d). The compensating controls are velocity limits per phone and per IP, a blocklist that staff can edit, and the confirmation call. Vendor claims about one-time-code fraud reduction are not relied on **[snippet, vendor]**. Revisit one-time codes only if fraud metrics justify it. **Uploads:** malware scanning is a non-functional requirement. The choice is a managed scanner or an open-source scanner in a worker; choose one and test it. |
| **Cost to change later** | High for hosting region and data model. Low for rate limits and blocklists. |
| **Decide by** | Hosting region: **before the first table**, after counsel's answer. Authentication, guest tokens and audit: before the first feature. |
| **Sources** | Product requirements, non-functional requirements, R35d and R54 **[opened, private notes]**. OWASP Authorization Cheat Sheet **[judgment]**: not opened in this brief. |

---

## 11. Observability, SLOs, backup and restore, release safety

| Field | Content |
|---|---|
| **Decision** | How the product targets are measured and alerted. How backups are restored. How risky releases are contained. |
| **Options** | (a) Dashboards only. (b) Multi-window burn-rate alerts on SLOs. (c) Alerts on raw error counts. |
| **Recommendation** | **(b).** The product targets are a p95 response time of 2.5 s or less for browsing and cart, a checkout-submit p95 of 3 s or less, and 99.5% monthly availability. **99.5% over a 30-day month allows about 3.6 hours of downtime.** Alert on error-budget burn rates over a short and a long window, as the Google SRE Workbook recommends **[snippet, not opened]**: https://sre.google/workbook/alerting-on-slos/ . **Backups:** use point-in-time recovery from the managed Postgres provider, and run a **restore drill monthly**, timed. Set an explicit RPO and RTO. Suggested starting values: RPO 15 minutes, RTO 4 hours. These are **[judgment]**, to be agreed. **Release safety:** feature flags, expand-then-contract migrations, and a one-command rollback to the previous image. Use the CI gate and preview deploys. |
| **Cost to change later** | Low for SLOs. Medium for migrations if expand and contract is skipped. |
| **Decide by** | Before launch. The restore drill must run once before launch. |
| **Sources** | Product requirements, non-functional requirements **[opened, private notes]**. Google SRE Workbook ch. 5 **[snippet, not opened]**. Earlier strategic note (OpenTelemetry, feature flags). |

---

## 12. Migration practice for a pre-launch system

| Field | Content |
|---|---|
| **Decision** | Whether to use strangler, parallel rebuild or big-bang replacement. How to phase. |
| **Options** | (a) Strangler fig over the old system. (b) Parallel rebuild, with the old system kept running. (c) Big-bang replacement. |
| **Recommendation** | **Walking skeleton first, then a single-codebase rebuild, with no strangler.** The strangler pattern exists to cut risk on a live system. Fowler's original argument is that "the most important reason to consider a strangler fig application over a cut-over rewrite is reduced risk" **[opened, bliki]**. The FindEg system has no live traffic, so there is nothing to strangle. The real risk is the one the owner has already felt: the boundary was rebuilt four times because it was never settled. So: (1) build a **walking skeleton** that runs one real path end to end (catalogue → cart → cash-on-delivery order → staff confirmation → tracking without SMS), deployed to staging early; (2) decide the boundary and the data model on that slice; (3) widen the slice by business capability, not by layer; (4) import any old data (for example catalogue) with a one-off script, not a running bridge. Fowler's 2024 "Rewriting Strangler Fig" was **[opened, introduction only]**. Azure's pattern page **[snippet, not opened]** lists the façade-as-bottleneck risks. Use it only if there is a live system to migrate. |
| **Cost to change later** | Low. This is mostly a process choice. |
| **Decide by** | Before the first table, because the skeleton fixes the boundary. |
| **Sources** | Fowler, original strangler application **[opened]**: https://martinfowler.com/bliki/OriginalStranglerFigApplication.html . Fowler, 2024 rewrite **[opened, introduction only]**: https://www.martinfowler.com/articles/2024-strangler-fig-rewrite.html . Azure strangler pattern **[snippet, not opened]**: https://learn.microsoft.com/azure/architecture/patterns/strangler-fig . |

---

## 13. Build versus adopt: Medusa, Saleor, Shopify, or custom

| Field | Content |
|---|---|
| **Decision** | Whether to build the commerce core or adopt a platform and add a custom school-list module. |
| **Options** | (a) Medusa v2 (open-source, Node/TypeScript, modular). (b) Saleor (open-source, Python/Django, GraphQL). (c) Shopify (hosted, with a custom app for school lists). (d) Custom build in the planned monorepo. |
| **Comparison** | See the table below. Effort figures are **not verified**: no sourced person-hour estimate was found for any option. |

| Criterion | Medusa v2 | Saleor | Shopify | Custom |
|---|---|---|---|---|
| Orders, inventory, versioned edits | Built in. Order versioning and inventory reservations are documented **[opened]** | Built in; channel model **[snippet]** | Built in; limited control over order model | You build it |
| Egypt payments (cash on delivery, local transfers) | Not found in the docs read. Likely plugin work **[unverified]** | Same **[unverified]** | Cash-on-delivery apps exist in the app store **[snippet, vendor]**. Local rails unverified | You build it. Manual rails are simple |
| Arabic right-to-left storefront | You build it | You build it | Theme-dependent, unverified | You build it |
| School lists, school portal roles, version history | Custom module on top of Medusa's module system | Custom app or plugin | Custom app; weakest fit | Native to the domain |
| Domain model control | Medusa owns the data model. This conflicts with the owner's framework-agnostic domain rule | Same; Django owns it | Shopify owns it | Full control |
| Effort, one developer plus agents | Medium: learn framework, extend modules | Medium-high: Python for a TypeScript-first owner | Low for launch, high for custom school logic | High: everything |
| Lock-in | Medium | Medium | High | None on vendors |

**Recommendation:** custom build, with Medusa's documented patterns borrowed (order versioning, reservation model). Medusa is the strongest adoption candidate; the reason not to adopt it is the owner's rule that the domain package owns the model. Shopify is the fastest launch but the weakest fit for school-list logic, and it adds lock-in. **This is a judgment call for the owner.** The evidence does not settle effort. A two-week spike (build the skeleton on Medusa and on custom code, compare) would settle it.

| Field | Content |
|---|---|
| **Cost to change later** | High either way. Switching platforms after launch means data migration. |
| **Decide by** | Before the first table. |
| **Sources** | Medusa order versioning and inventory **[opened]**: https://docs.medusajs.com/resources/commerce-modules/order/order-versioning/index.html.md . Medusa and Saleor overviews **[snippet, not opened]**. Shopify cash-on-delivery apps **[snippet, vendor]**. |

---

## 14. Multi-repo departments versus one monorepo for a solo developer

| Field | Content |
|---|---|
| **Decision** | One repository now, or one per department or project. |
| **Options** | (a) One monorepo with context packages and enforced boundaries. (b) One repository per project. (c) A hybrid. |
| **Recommendation** | **(a) now.** A solo developer pays for every cross-repository change, which means versioned contracts and coordinated releases. The earlier strategic note argues for enforced boundaries inside one repository first. **Split trigger:** split a package into its own repository only when at least one of these is true: (1) a second product (not FindEg) consumes the package; (2) a second maintainer owns it; (3) its release cadence is independent and has caused at least two coordinated-release failures in a quarter. Until one is true, the boundary is a package boundary and the architecture test enforces it. |
| **Cost to change later** | Medium. Splitting a package out is mechanical when boundaries are enforced. It is high when they leak. |
| **Decide by** | Can wait. Decide the trigger now, the split later. |
| **Sources** | Company model draft (private notes). Earlier strategic note (monorepo tooling). Shopify packwerk retrospective **[cited in the earlier note, not opened here]**. |

---

## 15. Corrections to the earlier strategic note and owner preferences

- **Hosting (§10):** the earlier note said data residency "was not researched; flag for owner". It is now researched (§10). The residency constraint applies to the hosting options that involve non-local regions.
- **Sections 1–9 and 11–12** were **not re-checked** in this brief, so no claim is made about them.
- **Owner preference, money in integer minor units with VAT included:** consistent with §2. No change.
- **No one-time code at checkout** (product requirements R35d) is the largest abuse-control decision. The compensating controls are in §10.

---

## 16. What could not be verified

- Current electronic receipt rules for business and consumer sales. Vendor sources only. §2 is not settled until the accountant confirms.
- Whether the data-protection requirements apply to each hosting option, and whether any notification deadline applies. Needs counsel.
- Official documentation for payment-provider cash-on-delivery, manual proof and instant-transfer merchant flows. Only the Paymob index was opened.
- Official courier API documentation. Only snippets were seen.
- Reservation behaviour of other commerce platforms at checkout (no official page found).
- Medusa and Saleor payment coverage for Egypt, and effort estimates for any option.
- Postgres Arabic stemming status in current PostgreSQL releases.
- Fowler's 2024 "Rewriting Strangler Fig" beyond its introduction.
- Fraud-reduction claims for one-time codes in Egypt (vendor claims only).
