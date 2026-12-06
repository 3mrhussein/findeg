# Coding Standards (reviewer)

findeg's standards live in the repo root, not here. Before reviewing, read:

- `CODING_STANDARDS.md` (repo root): the agreed lint, naming, library-layout and test rules.
- `AGENTS.md` (repo root): agent rules, domain docs and Next.js guidance.

Apply what those files say. Do not invent rules they don't contain. If this
summary and those files disagree, the root files win.

## Key rules (summary)

- Lint: `@eslint/js` recommended + TypeScript `strictTypeChecked`, plus React/Hooks/a11y/Next.js/Node presets where applicable. Keep preset checks; only narrow, justified overrides. Prettier formats.
- Shared tooling config lives under `configs/` (`eslint/`, `env/`, `tsconfig/`, `vitest/`, ...).
- Naming: non-function `const` camelCase or UPPER_SNAKE_CASE; functions (including function-valued constants) camelCase; types, interfaces, enums, classes PascalCase; React components in `.tsx` PascalCase. Preserve external property names, alias locally.
- Libraries under `packages/`: source files only `index.ts`, `types.ts`, `constants.ts`, `helpers.ts` (`index.tsx`, `helpers.tsx` for JSX); directories only `helpers/`, `features/`, named modules inside those, and `__tests__/`; bounded contexts are named modules under `src/features/`; modules export through their index; package exports expose only the root index and `types.ts`.
- Tests: implementation directories need executable tests in `__tests__/`; Vitest coverage of 80% per implementation file (lines, statements, functions, branches); `constants.ts` and `types.ts` are excluded.
- Next.js: the server/client boundary is Next.js's job. Never add `server-only` or bundler workarounds in `backend`, `db` or `packages/*`; read the bundled Next.js docs (see `AGENTS.md`) before Next.js-specific changes.
- Checks: in Sandcastle, the harness runs type-check, lint and unit tests of the affected packages after the review. Run only the tests that cover code you change; never repo-wide `pnpm type-check`, `pnpm lint` or `pnpm test`.
