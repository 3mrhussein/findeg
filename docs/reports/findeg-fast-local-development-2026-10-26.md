# FindEg fast local development: the problem, our reasoning and where we stand

**Status: 26 October 2026, Africa/Cairo.** Based on the live decision map, its resolution comments and the published experiment evidence. This report explains the effort; it does not select another architecture or resolve the pending experiment.

## Brief overview

We want Storefront and Dashboard to run locally with much less database setup and resource overhead: no Docker and no separately provisioned PostgreSQL server. Both apps must still run the real business operations against shared, editable sample data that survives restarts.

We first chose to test **PGlite behind a shared Socket host**, keeping the existing Drizzle/postgres.js queries. This offered the smallest expected application change. Storage checks were promising, but real Dashboard use and concurrent queries exposed compatibility failures.

We then chose to evaluate **one narrowly scoped upstream Socket patch**. It fixes the original concurrent-query collision, but the shared engine still leaks persistent statement/session state between clients. That fails the agreed compatibility gate.

**We have selected and tested directions, but have not selected a final storage architecture.** The latest failed result awaits your evaluation. Recovery, full workflow compatibility and the required RAM/startup improvements remain unproven. [Map: Fast local development without Docker](https://github.com/3mrhussein/findeg/issues/518).

## 1. What problem are we actually solving?

The goal is a useful local development environment with less infrastructure to install, start and maintain. Removing Docker is valuable only if developers can still exercise FindEg's real behavior.

The agreed destination therefore combines four requirements:

1. Run both actual apps without Docker or a separately provisioned PostgreSQL server.
2. Preserve existing login, permissions, validation, pricing and business operations.
3. Share editable sample data across the apps and retain it until an explicit reset.
4. Demonstrate both lower whole-stack RAM and faster startup against a comparable baseline.

An automatically launched database helper process is allowed. “No separately provisioned server” does not mean “no helper process.” Production continues to use PostgreSQL, and its integration/concurrency verification remains required.

The map's deliverable is an implementation-ready design and bounded delivery plan. It is not the final development-mode implementation. [Map destination and constraints](https://github.com/3mrhussein/findeg/issues/518).

## 2. Why replacing the database is harder than supplying sample responses

FindEg depends on more than tables containing plausible values. Its current operations use PostgreSQL-specific types and SQL, integrity triggers, error codes, transactions and locking. Order Acceptance and Order Status changes coordinate stock, Orders, Outbox records and other effects atomically: related changes must succeed or roll back together.

The code is also connected to the current driver. Some contexts accept an injected Drizzle database, while other paths still obtain the default connection directly. There is no complete storage-neutral adapter that can simply be switched to an in-memory implementation.

This led to an important rule: **preserve the existing operations and Domain rules; change how development storage is supplied where possible.** A substitute must also preserve relevant database guarantees. Reusing Domain functions alone would not preserve constraints or transaction behavior. [Architecture evidence and alternatives](https://github.com/3mrhussein/findeg/blob/4bef27b823cfb53d61ce77968eb0bdf6ce98aad1/docs/research/fast-local-architecture-evidence.md).

## 3. Directions we considered

These options address different layers: the database engine, how two app processes reach it, and whether application persistence interfaces must change.

| Direction | Why it was attractive | Main cost or limitation | Position reached |
| --- | --- | --- | --- |
| **PGlite through one shared Socket host, retaining Drizzle/postgres.js** | Reuse existing SQL, migrations, transactions and operations; smallest expected application change | Multiple clients share one underlying engine session; protocol state and recovery need proof | Selected for the first experiment, then a bounded patch experiment; both exposed compatibility failures |
| **Direct PGlite driver behind a shared owner** | Retain real SQL while avoiding the Socket adapter | Two separate app processes still need a transport to the owner; driver-specific types, results and transaction handling need reconciliation | Considered; not selected or prototyped as a two-app architecture |
| **Shared host running the canonical business operations** | Operations and their transactions stay together beside the database | Adds remote calls, trusted identity propagation, authorization integration, error handling and Money/Date serialization | Considered; not selected or prototyped |
| **Context-owned persistence adapters, potentially with durable fakes** | Introduce deliberate storage substitution and potentially improve isolated tests | Broad query migration; shared durability, cross-context transactions, constraints and error behavior still need explicit implementations | Retained as a larger alternative; not an existing switch |
| **PostgreSQL emulator such as pg-mem** | Easy in-memory setup and PostgreSQL-like interfaces | Research found mismatches involving numeric/timezone behavior, PL/pgSQL/triggers, locking and durability | Assessed as unsuitable for transparent coverage of the agreed destination; not runtime-tested here |
| **Canned API or whole-operation mocks** | Quickly produce screens and predictable responses | Bypass the business behavior we want to develop and verify | Ruled out by the fidelity requirement |
| **Keep separately provisioned PostgreSQL** | Preserve the current database environment | Retains the setup dependency this effort aims to remove | Remains the production/verification baseline; does not meet this map's destination |

These are the alternatives documented during the effort, not an exhaustive survey of every possible database. Research recommended PGlite **for evaluation**, without declaring it compatible or faster. [Persistence comparison](https://github.com/3mrhussein/findeg/blob/4fd0b10de83af8d8ed61f999e17921f85454a36e/docs/research/fast-local-persistence-options.md), [architectural decision](https://github.com/3mrhussein/findeg/issues/525#issuecomment-6389428495).

## 4. How our reasoning developed

### First: define “real local development”

We agreed to preserve all currently implemented database-backed workflows, including checkout, Orders, School Supply Lists and Business Partners. We also clarified behavior outside storage:

- Emails must be captured locally while preserving real codes, tokens, invitation links and Outbox behavior. Delivery failure, timed retry and manual drain must remain exercisable.
- An authorized Dashboard edit must appear on the next normal Storefront refresh. Sharing a database alone is insufficient because the apps have separate caches.
- Provided sample images must work locally without internet.
- Existing unfinished CSV import, media upload and invitation-email wiring must be disclosed; completing those features is outside this effort.

This prevented an easy-looking implementation from quietly becoming a reduced demo. [Define fast-mode workflow fidelity and external effects](https://github.com/3mrhussein/findeg/issues/521#issuecomment-6389145902).

### Second: choose the smallest plausible experiment

The initial database research produced a provisional PGlite experiment. Before executing it, we stepped back to compare architectures: a promising engine did not settle how both app processes should share storage. The architecture decision became an explicit prerequisite to the prototype.

You chose **“current SQL seam first”**: keep the existing place where queries reach the database and test one automatically managed, file-backed PGlite Socket host shared by both apps.

Each app would keep running its existing operations and Drizzle/postgres.js calls. The host would own the database and its data directory. We did not choose two independent per-app stores or independently open one directory from both apps.

The rationale was to test whether we could remove provisioning overhead before paying for a broad persistence refactor. The explicit condition was to return to architecture if fidelity or recovery failed. This selected an experiment, not final storage. [Investigate architecture alternatives for fast local development](https://github.com/3mrhussein/findeg/issues/525#issuecomment-6389428495).

### Third: test the released shared-host candidate

The first prototype used PGlite **0.5.11**, Socket **0.2.14**, postgres.js **3.4.9** and Drizzle **0.45.4**.

Substantial checks passed: initialization, all 21 historical migrations, actual seed/reset runs, sampled exact Money/date/JSONB/array mappings, sequence advancement, constraint/error metadata, snapshot integrity, savepoints and rollback. A client disconnect between statements rolled back its transaction and allowed a peer to progress. Committed edits survived an orderly host restart.

Both actual apps ran. Storefront accepted the seeded Customer login. Dashboard rejected invalid credentials and a Customer account; Staff authenticated, but analytics failed with two errors:

| Error | Observed meaning |
| --- | --- |
| `08P01` | A query supplied one parameter while the selected prepared statement expected two |
| `25001` | Transaction isolation was being set after a query had already run |

A tiny reproduction removed application, cache, email, schema and fixture code: two independent clients concurrently ran a one-parameter and a two-parameter Drizzle query. Each client already had a maximum pool size of one. Socket failed immediately; the identical PostgreSQL 16.15 control passed ten rounds.

This showed why migrations and login were insufficient evidence: a database could store the schema correctly while its transport mishandled concurrent requests. You accepted the first experiment's failed compatibility outcome and a return to architecture. [Prototype a shared PGlite host through FindEg's current SQL seam](https://github.com/3mrhussein/findeg/issues/524#issuecomment-6390430934).

### Fourth: separate query correctness from recovery

The first prototype also found that cancellation and a configured 50 ms statement timeout did not interrupt a roughly 500 ms query. It finished, and its peer progressed afterward.

You allowed continued evaluation with this limitation **for that prototype only**. That did not waive recovery for the final design or accept the later application failures. [Prototype interruption limitation and your accepted continuation](https://github.com/3mrhussein/findeg/issues/524#issuecomment-6390243003).

The later decision allowed automatic database-owner restart only with a finite deadline enforced outside the embedded execution thread, durable committed data, rollback of uncommitted work, visible request failures, explicit uncertain outcomes and no blind replay of non-idempotent commands.

The reasoning is practical: a caller timing out does not prove a database stopped working. Retrying a possibly committed write can duplicate an effect. Restarting the helper is acceptable only if the resulting data and request outcomes are safe and understandable. This is an agreed recovery contract, not an implemented capability. [Bounded repair and recovery decision](https://github.com/3mrhussein/findeg/issues/526#issuecomment-6390989364).

### Fifth: diagnose the collision before choosing a repair

Instrumentation proved the reduced `08P01` mechanism:

1. Client A defines its unnamed statement using one parameter.
2. Client B replaces that unnamed statement with a two-parameter statement.
3. Client A binds its one parameter against B's statement.

The released Socket queue serialized individual protocol messages rather than protecting the complete exchange. Reversing invocation reversed the error; serial execution passed. Reducing each client's pool to one therefore could not solve interference between separate clients. [Instrumented query-state diagnosis](https://github.com/3mrhussein/findeg/blob/79f6b38b4663b3d54e1067ae3d1625c117fd976c/db/diagnostics-pglite-query/README.md).

The Dashboard `25001` remained separate. Bounded transaction probes did not reproduce it; heavier parameterized traffic exposed other statement/portal errors and an unsettled round. We did not treat those observations as proof of a common cause or a fix. [Independent transaction-state diagnosis](https://github.com/3mrhussein/findeg/blob/cfb06a4318f70b57a260bba80aaf5ff59b5d52f0/db/diagnostics-pglite-transaction/README.md).

### Sixth: choose one bounded upstream-patch evaluation

You chose to evaluate the existing upstream isolation patch at exact commit `bb4e8b0797adb8a63e19ac66c423ae46c0d306fa`. It holds one client's ownership until the backend reports that the exchange is complete.

This was a chance to preserve the existing application interface with a narrow repair before considering a larger architectural change. It did not authorize a permanent shipping fork, session virtualization, a new protocol implementation or an incidental operation-host refactor. The upstream change remains open and unmerged at the live check for this report. [Choose how to preserve concurrent Drizzle queries after the shared PGlite Socket failure](https://github.com/3mrhussein/findeg/issues/526#issuecomment-6390989364), [upstream change](https://github.com/electric-sql/pglite/pull/977).

### Seventh: discover the patch's limit

The selected implementation diff was applied to the released Socket source. The patched candidate passed the original concurrent query pair, reversed invocation and larger parameterized pool traffic. Each completed ten rounds with correct values.

However, **protecting one exchange did not isolate state that survives after it**:

- Client B could execute a named statement created only by A and receive A's synthetic value. PostgreSQL correctly reported that B had no such statement.
- B could not independently create the same statement name; Socket reported a duplicate-name collision. PostgreSQL allowed each session its own statement.
- After A selected Europe/Paris and B selected UTC, both Socket clients read UTC. PostgreSQL kept the settings independent.

These were explicit compatibility probes. They establish synthetic protocol/session leakage, not an observed disclosure of business data. The timezone probe also does not claim that FindEg currently sets different per-client timezones.

Fixing these persistent-state issues would exceed the selected queue/parser patch. The experiment therefore stopped before the later app, recovery and performance gates. The latest checkpoint recommends accepting this failed candidate and returning to architecture, but **that outcome has not yet been accepted by you and the ticket remains open**. [Evaluate the pinned PGlite Socket isolation patch against both apps](https://github.com/3mrhussein/findeg/issues/527#issuecomment-6401088202).

## 5. What is proven, and what remains limited?

| Area | What the evidence supports | What it does not establish |
| --- | --- | --- |
| Storage compatibility | Original candidate passed migrations, seeds and substantial sampled storage checks | Complete application compatibility or a production-ready mode |
| Original query collision | Instrumented cause proven; pinned patch repairs the reduced case | Complete isolation between logical clients |
| Persistent client state | Released and patched Socket failed named-statement/session isolation; fresh PostgreSQL 16.14 passed all six latest control scenarios | That every PGlite integration architecture must fail |
| Dashboard analytics | Original real Dashboard failed | Cause or repair of the separate `25001` error; patched actual-app success |
| Recovery | Original between-statement disconnect and orderly restart checks passed; safety requirements agreed | In-flight cancellation, crash/stall recovery or safe bounded automatic restart |
| Development-only packaging | Latest isolated harness used `devDependencies`, omitted them in a production-only install and rejected non-development activation | Production independence of final app builds/deployed artifacts |
| Developer usefulness | Both lower whole-stack RAM and faster startup are required | Any measured RAM or startup improvement; comparisons remain unrun |

The patched experiment did not rerun either actual app. Full checkout, Order Status, School Supply Lists, Business Partners, cross-app refresh visibility, local Outbox failure/retry, offline images and structured app restarts remain unproven across the complete proposed mode. Real PostgreSQL contention verification also remains necessary: one serial embedded engine cannot certify behavior involving multiple production database backends. [Latest experiment evidence and limits](https://github.com/3mrhussein/findeg/blob/a5f9a3e1ba780dbdfe808fd0f512fb20c81017c9/db/prototype-pglite-isolation-patch/README.md).

## 6. Where we are now, and what comes next

**Our last agreed direction was “evaluate the bounded Socket patch.” It was not “ship PGlite.”** The measured result is a partial repair that fails the agreed isolation gate. The recommendation to return to architecture is pending your evaluation; no replacement has been chosen.

The evidence narrows the next architectural discussion. A direct-driver shared owner, a host of canonical operations or deliberate persistence adapters are documented alternatives. Their extra transaction, transport and maintenance responsibilities must be compared explicitly. They are not proven drop-in solutions. Revisiting the Socket route would likewise require a new bounded decision, rather than quietly expanding this patch.

Before implementation, the map still needs to settle:

1. The latest experiment's accepted outcome and the next architectural route, with any further required evidence.
2. [Choose the storage and process boundary for fast local development](https://github.com/3mrhussein/findeg/issues/520): the final engine, ownership and access model.
3. [Define sample data, persistence and worktree isolation](https://github.com/3mrhussein/findeg/issues/522): fixtures, reset, state location, schema upgrades, ports/cookies and isolated worktrees.
4. [Define developer commands and evidence required for the fast mode](https://github.com/3mrhussein/findeg/issues/523): startup/restart/reset commands, diagnostics, recovery budgets, real-PostgreSQL selection, acceptance measurements and delivery boundaries.

The final design must activate only under `NODE_ENV=development`; setup-only packages must be `devDependencies`, and production must work without them. It must retain Domain ownership and canonical business operations throughout. Once the decisions are clear, the map calls for specification and delivery tickets before implementation. [Current map and remaining scope](https://github.com/3mrhussein/findeg/issues/518).

