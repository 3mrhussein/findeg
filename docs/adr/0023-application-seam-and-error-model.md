---
status: accepted
---

# Application seam and error model

Each app calls the bounded contexts in-process, from its own server modules. HTTP Route Handlers exist only for callers outside the app. Expected business rejections are returned as typed results, even when the pure domain throws them internally. Throws are reserved for broken invariants and infrastructure failures.

This is the target, not today's code. Legacy files sit on allowlists until their phase rebuilds them.

Sources: [#645](https://github.com/3mrhussein/findeg/issues/645), [#651](https://github.com/3mrhussein/findeg/issues/651), [#652](https://github.com/3mrhussein/findeg/issues/652), [#653](https://github.com/3mrhussein/findeg/issues/653).

## Decisions

- **In-process seam per app.** Each app has a `src/data/<context>/` layer. Each context slice has two server modules. `queries.ts` starts with `import 'server-only'`, checks scope, reads through the context and returns UI-safe data. `actions.ts` starts with `'use server'`, exports only wrapped actions and invalidates caches. UI modules (`src/app`, `src/components`) import only these modules, never a context package or the database. dependency-cruiser enforces this.
- **HTTP only for outside callers.** Route Handlers serve callers outside the app: public JSON feeds, the worker calling the storefront to refresh cached pages, and payment webhooks once they exist. No Route Handler is a cron trigger, because the worker runs the timers.
- **Context functions are plain.** A context exports plain functions and types through its public entry point. Each command or query takes an explicit input, and an explicit actor where authorization applies. It runs inside the caller's transaction when it writes, and returns a Result. Context packages never import Next.js or `server-only`, never read cookies or headers, and receive time and randomness as arguments ([ADR-0018](0018-domain-package-is-the-pure-rich-business-domain.md)). Ports exist only for external systems, such as email, file storage and payment providers.
- **Every exported action is wrapped.** Every exported server action is created with `defineAction`. It declares a realm: staff with a named permission, customer, partner, guest order, or an explicit public opt-in. It validates raw input with a Zod schema, resolves the session from Identity, checks realm and permission, and passes a typed actor to the handler. Refusals return `AUTH_UNAUTHENTICATED` or `AUTH_FORBIDDEN`. Invalid input returns `VALIDATION_INVALID_INPUT`. Ownership checks on individual records happen inside the owning context, using the actor. Next.js `redirect` and `notFound` signals pass through.
- **Enforcement of the wrapper.** An ESLint rule requires `defineAction` on every exported function in `src/data/*/actions.ts`. A CI test lists every `'use server'` export in both apps and fails on any that is not wrapped.
- **Result for business rejections.** A Result is `{ ok: true; data: T } | { ok: false; error: { code: E; details?: Record<string, unknown> } }`. `Result<T, E>` (`ok`, `err` and `assertInvariant`) lives in pure, browser-safe `@findeg/domain-errors` (zero Node or database dependencies) so Client Components, Server Actions, contexts and `@findeg/platform` share one type without client-bundle leak risk. Validation failures, missing records, invalid state transitions, insufficient stock and refusals return `ok: false` with a stable code. Broken invariants and infrastructure failures throw. Next.js error boundaries catch them in pages, and Route Handlers answer with a generic 500. A lint rule forbids throwing business error classes and raw `new Error` in context command and query modules.
- **Batch-by-ID read composition and explicit public exports.** Cross-context reads compose parallel batch-by-ID public queries at the app seam (`src/data/<context>/queries.ts`) or consuming context instead of cross-schema SQL JOINs, avoiding both coupling and N+1 queries. Every context `src/index.ts` uses explicit named exports; wildcard `export *` is forbidden.
- **Domain throws stay inside the domain.** [ADR-0018](0018-domain-package-is-the-pure-rich-business-domain.md) lets the pure `@findeg/domain` package throw a typed `DomainError` with a stable code when a business rule is breached. The context's command or query catches it at its boundary and returns `ok: false` with that code. The no-throw rule governs context command and query modules, not `packages/domain`.
- **The UI owns the text.** The UI turns a code and its details into Arabic and English messages. Contexts never return localized copy.
- **Error codes per context.** Each context owns a table of its codes, named `<CONTEXT>_<REASON>` in SCREAMING_SNAKE_CASE. Platform owns three shared codes: `VALIDATION_INVALID_INPUT`, `AUTH_UNAUTHENTICATED` and `AUTH_FORBIDDEN`. Each table has the columns `Code | HTTP status (Route Handlers only) | Details shape | When returned`. No table has codes for server failures, because those throw.

## Considered options

- **REST Route Handlers for every app call.** Rejected: HTTP is only for outside callers. The apps' own calls do not need an HTTP contract.
- **Typed RPC.** Rejected for now: there is no third client. A mobile app or partner integration would change this.
- **Class services with ports for every dependency.** Rejected: plain functions with explicit arguments are less ceremony. Ports are kept for external systems only.
- **Throwing for every failure**, or **Result for every failure.** Rejected in favour of the hybrid, which keeps business code free of HTTP status.
- **Per-handler authorization checks**, or **a policy engine.** Rejected in favour of one wrapper, so every entry point follows the same rule.
- **A central error catalog.** Replaced by the per-context code tables.

## Consequences

- Until the rebuild phases finish, legacy files sit on shrink-only allowlists for the no-throw rule and the action enumeration test, and the wrapper and no-throw rules do not yet hold for them.
- A third client, such as a mobile app, would need HTTP contracts for its calls. That is the point to revisit this decision.
