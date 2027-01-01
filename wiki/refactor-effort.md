# Refactor effort

Dated record of the FindEg refactor: what it is, where its plan and map live, and what is out of scope. Last updated **30 Dec 2026**.

Related: [Approved decisions](approved-decisions.md) · [Owner preferences](owner-preferences.md) · [Publication rule](publication-rule.md) · [Wiki index](index.md)

## What it is

- **Planning began 26 Dec 2026**, audited at commit `e149bb2a5` (develop). Nothing was built in the planning pass.
- **Goal:** replace the shared data layer and the cross-context imports with eight bounded contexts, one Postgres schema each, a platform layer, and enforced boundaries. Retail launches first; schools and partners follow as an extension.
- **Approach:** in place, phased (P1 to P8), with named rewrites. No strangler and no dual-run, because there is no live data (settled 26 Dec 2026).
- **Plan:** [docs/refactor/plan.md](../docs/refactor/plan.md) (decision register and phases). Research: [docs/refactor/commerce-practices.md](../docs/refactor/commerce-practices.md).

## Where the map lives

- **Map:** a GitHub issue labelled `wayfinder:map` in the findeg repository. Its tickets are sub-issues, and blocking is recorded with GitHub's native dependencies. Map: [Map: FindEg architecture refactor](https://github.com/3mrhussein/findeg/issues/631) (created 30 Dec 2026). Sub-issues are tickets #632–#646; the acceptance ticket #639 is closed.
- **Ticket types:** `wayfinder:research` (AFK fact-finding), `wayfinder:task` (manual work that unblocks a decision), `wayfinder:grilling` (decision in conversation), `wayfinder:prototype` (decision from a throwaway prototype).
- **Triage labels** are not used on map tickets. Those tickets are decisions, not implementation work.

## Decided scope

- Retail launch first; schools and partner features are phase 8 and do not gate retail.
- Partner rewards and settlement are deferred ([ADR-0013](../docs/adr/0013-partner-rewards-deferred-to-attributed-order-reads.md)).
- Framework-agnostic packages: `backend`, `db` and `packages/*` carry no Next.js-specific markers. The Next.js apps own the server and client boundary.

## Out of scope (defaults)

These areas have a default and are out of scope. They are not open gaps. A default returns to the map only if its trigger happens.

- Digital payment gateways (card, wallet): hook only, no provider. Returns when the owner picks a provider.
- Customer reviews: out of launch scope.
- Returns policy automation: default is no self-service returns; contact FindEg.
- Customer self-cancel: default is that customers contact FindEg and Operations cancels.
- Courier API integration: default is a manual shipment record.
- Dedicated search engine: default is trigram search behind a port.
- Server-held cart: default is a client-held cart.
- Multi-currency or multi-country delivery: not in any source.

## Related issues (not edited by the refactor map)

- Backlog issue on giving each bounded context its own tables: subsumed by the map; closing it is a later owner decision.
- Production certification and controlled release: the gate for retail launch (phase 7).
- UI design-system work: out of scope for this map.
- TypeScript standards link: left alone; it is a reference, not a decision.
