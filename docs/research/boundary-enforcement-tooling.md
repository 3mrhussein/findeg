# Boundary enforcement tooling

Investigation for #638 (map #631) · 30 December 2026

**Recommendation: use dependency-cruiser as the one configuration for context import rules, keep the Node and TypeScript exports maps as the package surface, and build the schema-ownership, cross-schema foreign-key and raw-SQL checks as separate static checks. Do not adopt eslint-plugin-boundaries now.** Neither dependency-cruiser nor ESLint sees a raw SQL string, and no candidate can judge foreign-key ownership, so those two checks need building either way.

## Where each kind of violation is visible

```
 import or SQL in packages/<ctx>/
   │
   ├─ package path  @findeg/school-lists/src/…  ─► exports map blocks it
   │                                              ─► TypeScript TS2307; dependency-cruiser "not-to-unresolvable"
   ├─ relative path ../../../school-lists/src/… ─► exports map bypassed
   │                                              ─► only dependency-cruiser's regex rules and ESLint boundaries see it
   ├─ root barrel   @findeg/db/schema          ─► allowed by design; the import path does not show the owning schema
   └─ SQL string    sql`… inventory.x …`       ─► no import at all; no candidate sees it
```

## Method

- Repo: `origin/develop` at `e149bb2a5`, in worktree `docs/research-boundary-tooling`. Installed with `pnpm install --frozen-lockfile --ignore-scripts`. No `package.json` or lockfile change.
- Tools were installed in a scratch directory outside the repo: dependency-cruiser 18.9.1; eslint-plugin-boundaries 7.4.5 (`@boundaries/config` 1.0.3, `@boundaries/elements` 3.3.4), run on the repo's ESLint 10.13.0. For the exports-map check I used the repo's own TypeScript (`typescript6` 6.0.2) on `packages/orders`.
- Seeded violations, in `packages/orders/src/__boundary_seed__/` (uncommitted, deleted afterwards):
  1. Deep internal of another context: `@findeg/school-lists/src/features/lifecycle`.
  2. Another context's schema module: `@findeg/db/src/schema/inventory/inventory`.
  3. Raw SQL naming another schema: `` sql`select count(*) from inventory.inventory_balances` ``.
- Extra probes, beyond the ticket: 1r and 2r reach the same targets by relative path. 2b reaches the inventory schema through the root barrel `@findeg/db/schema` as a control that should pass.
- Clean baseline without seeds: dependency-cruiser 778 modules, 0 violations, 0 unresolved. ESLint 686 files, 0 messages. TypeScript 0 errors.

## Seeded-violation results

| Case | dependency-cruiser | eslint-plugin-boundaries (configured) | TypeScript + exports map |
| --- | --- | --- | --- |
| 1 deep internal, package path | Caught, only as an unresolvable import | Caught (`entry-point`) | Caught, TS2307 |
| 1r deep internal, relative | Caught by the context rule | Caught (`entry-point`) | Missed (compiles) |
| 2 schema module, package path | Caught, only as an unresolvable import | Caught (`dependencies`) | Caught, TS2307 |
| 2r schema module, relative | Caught by the schema-ownership rule | Caught (`dependencies`) | Missed (compiles) |
| 2b schema via root barrel (control) | Passes, as intended | Passes, as intended | Passes, as intended |
| 3 raw SQL naming another schema | Missed | Missed | Missed |

## Candidate findings

**dependency-cruiser.** One configuration generated from a list of contexts. A regex context rule and a schema-ownership rule cover relative paths, and the standard `not-to-unresolvable` rule turns the exports map into a failing check. It is blind to strings, so raw SQL passes. A new context needs one entry in the owners map.

**eslint-plugin-boundaries 7.4.5.** It missed things until configured, and the misses were silent:
- Without an `import/resolver` that knows TypeScript extensions, relative targets were unknown and produced 0 messages.
- Under the pnpm workspace layout, a package-path import resolved through `node_modules` was classified as external and missed. Setting `preserveSymlinks: false` fixed it.
- `entry-point` is deprecated in v7. Its `default` also changes meaning: with `disallow` as the default for every element, the clean baseline flagged 20 schema-to-schema imports in `db/src/schema`. Those are schema folders, not contexts. The rule has to exempt them explicitly.
- Legacy string selectors and bare `allow`/`disallow` entries were accepted or warned inconsistently, so the working grammar took several trial runs.

**Node and TypeScript exports maps.** These block package-path deep imports at the source (seeds 1 and 2), which the repo already relies on. They do not stop relative paths (1r and 2r compile) and never see strings.

## Are separate data checks still needed?

**Schema ownership: yes.** Import rules cannot tell which schema owns a table when the root barrel is the import path, and control 2b passes every tool. A check should read each Drizzle table's schema, using `getTableConfig(table).schema` against the owning context, and fail on a mismatch.

**No cross-schema foreign keys: yes.** Imports do not show `.references()` edges. A grep of `db/src/schema` finds about 16 (file, referenced table) pairs where one schema folder references a table in another, for example `sales/orders.ts` → `identity/users` and `catalog/products`. `db/src/schema/catalog/README.md` documents cross-schema references as the design. I could not find the text of the "no-cross-schema-foreign-key rule" in the repo's docs or in map #631, so which rule applies needs the owner to confirm. Once confirmed, the check can walk the Drizzle foreign-key metadata and compare schemas, or query `pg_constraint` on a migrated database.

**Raw SQL: yes.** A small static check for `<schema>.` tokens in `sql` templates and string literals, or a query in the integration database.

## Recommendation

1. Use dependency-cruiser for context import rules: the generic context rule, `not-to-unresolvable`, and folder-level schema ownership, generated from one owners map.
2. Keep the Node and TypeScript exports maps as the package surface.
3. Do not adopt eslint-plugin-boundaries now. It missed silently until configured, and its entry-point rule is deprecated in v7.
4. Build the three data checks above as separate, explicit checks. They are not import rules.

## Not tested, and limits

- The no-throw rule was not tested: it is not one of the ticket's seeded violations.
- No raw-SQL rule was built or run for any candidate.
- Each seed sat alone in one file. This is not a mutation test of the whole repo.
- The owners map (`orders` and `partners` → `sales`, `school-lists` → `school-engine`) is my assumption from the folder names.
- Scratch configs live in `/tmp`, outside the repo, and are not persisted.
