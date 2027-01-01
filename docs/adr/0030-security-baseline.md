---
status: accepted
---

# Security baseline (SEC-1)

FindEg enforces a baseline security posture across both Next.js apps, bounded contexts, session cookies, public endpoints, secrets handling, and dependency supply chains. Server-action wrapping, secret-free client bundles, and static security gates are enforced mechanically in CI today; per-endpoint rate limiting and full migration of legacy allowlisted actions roll out incrementally as each context is rebuilt.

Sources: [#684](https://github.com/3mrhussein/findeg/issues/684), [#693](https://github.com/3mrhussein/findeg/issues/693), [ADR-0023](0023-application-seam-and-error-model.md), [ADR-0027](0027-identity-realms-sessions-and-guest-access.md), [ADR-0029](0029-hosting-privacy-and-staging-defaults.md).

## Decisions

- **Mandatory `defineAction` wrapper.** Every exported Server Action in `frontend/storefront` and `frontend/dashboard` must be created via `defineAction`, declaring its realm (`staff` with a named permission, `customer`, `partner`, `guest-order`, or explicit `public` opt-in), validating raw input with Zod, resolving the session through Identity, and returning structured `AUTH_UNAUTHENTICATED`, `AUTH_FORBIDDEN`, or `VALIDATION_INVALID_INPUT` results ([ADR-0023](0023-application-seam-and-error-model.md)). Enforcement runs in CI via AST export enumeration (`scripts/architecture/define-action-gate.test.mjs`) backed by a shrink-only legacy allowlist (`scripts/architecture/define-action-allowlist.json`); inline `'use server'` directives are likewise tracked on that shrink-only allowlist.
- **Secure cookie flags and session revocation.** Session cookies and guest-order cookies are issued with `HttpOnly`, `Secure` (in HTTPS/production environments), and `SameSite=Lax`, with bounded lifetimes and explicit expiry ([ADR-0027](0027-identity-realms-sessions-and-guest-access.md)). Staff role, permission-override, or deactivation changes bump `authorizationVersion` on `identity.users`, immediately invalidating stale sessions rather than waiting for cookie expiry.
- **Rate limiting on sensitive and public endpoints.** Authentication flows (login, registration, password reset), guest-order access requests and OTP verification, checkout submission, and public JSON/mutation endpoints apply bounded rate limiting (with database-enforced attempt and hourly request caps where state is durable, as in `orders.guest_access_requests`, and edge/app-layer throttling on request bursts). Failed lookups return uniform responses so order references, emails, and account existence are not enumerable.
- **Secret hygiene.** Environment configuration is validated through `@findeg/env` at startup; server-only secrets (database credentials, signing keys, guest-access HMAC secrets, email provider tokens) must never appear in `NEXT_PUBLIC_*` variables or client bundles. Client-bundle source-map verification (`scripts/architecture/client-bundle.mjs`) runs on both Next.js builds in CI to prove server modules and secrets cannot leak to browser chunks. Secrets, credentials, tokens, and personal data are never committed to git or written to application logs, traces, outbox payloads, or `platform.audit_log` snapshots ([ADR-0029](0029-hosting-privacy-and-staging-defaults.md)).
- **Supply-chain and static security scanning.** Package installation enforces `pnpm` `minimumReleaseAge` and an explicit `allowBuilds` allowlist so newly published compromised releases and arbitrary install scripts are blocked by default. GitHub Actions runs CodeQL static analysis, Dependabot monitors dependency vulnerabilities and updates, and `CI / Gate` blocks merges on lint (including `findeg/no-context-throw`), strict type-checking, unit/integration tests, `pnpm test:architecture` (db surface lock, `dependency-cruiser`, raw-SQL ownership scanner, explicit named exports, shrink-only `defineAction` gate), and both Next.js production builds with client-bundle verification.

## Considered options

- **Relying on code review alone for Server Action auth and input validation.** Rejected: a single missed check exposes an unauthenticated HTTP-callable Next.js action endpoint. AST export enumeration fails CI closed on any unwrapped export.
- **Permissive client cookies or waiting solely on TTL expiry for staff permission revocation.** Rejected: stolen or stale sessions must be unreadable from JS (`HttpOnly`), protected from CSRF (`SameSite=Lax`), and immediately revocable via `authorizationVersion`.
- **Unrestricted `pnpm` installs or skipping static analysis.** Rejected: `minimumReleaseAge`, `allowBuilds`, CodeQL, and Dependabot close common supply-chain and vulnerability regression paths at low maintenance cost.

## Consequences

- Adding a new `'use server'` export without `defineAction`, adding a new raw `throw` in a non-allowlisted context module, adding a wildcard `export *` on a context entry point, or importing legacy `@findeg/db` barrels or `.query.*` APIs immediately fails `CI / Gate`.
- Removing a legacy throw or migrating a legacy action/inline `'use server'` directive requires shrinking the corresponding JSON allowlist in the same PR, ensuring security debt moves monotonically toward zero.
- External payment webhooks and third-party APIs introduced in later phases must extend this baseline with signature verification, replay protection, and endpoint-specific rate limits.
