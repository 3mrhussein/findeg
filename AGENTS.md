# IMPORTANT

Before any other action in the codebase:
1. **Branch naming**: Check `git branch --show-current`. Unless it is `develop` or `main`, the branch must be `<type>/<kebab-case-slug>` with type one of `feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert`; if it is not, rename it now with `git branch -m <type>/<slug>`.
2. **Sync with develop**: Before starting implementation on any task branch, ensure your branch is up to date with latest `develop`. Run `git fetch origin develop && git merge origin/develop` (or create new branches directly from fresh `origin/develop`) so work builds on current code and avoids preventable conflicts.
3. **Root repository immutability**: NEVER modify, stage, or commit files directly in the root repository directory when working on tasks, bug fixes, or framework adjustments. The root repository tracks `develop` and must remain 100% clean at all times. Always use `pnpm wt:new <type>/<slug>` to create an isolated worktree before modifying any code or configuration. Sub-agents must execute within their assigned worktree directories.

## Agent skills

### Worktrees

Always manage worktrees using the workspace automation script:
- **Create**: Run `pnpm wt:new <type>/<slug>` (or `node scripts/worktree.mjs create <type>/<slug>`). Automatically validates branch naming, fetches `origin/develop`, and creates the worktree rooted at fresh `origin/develop`.
- **Teardown**: Run `pnpm wt:rm <path-or-branch>` (or `node scripts/worktree.mjs remove <path-or-branch>`). Safely dismantles the worktree and cleans up untracked editor/build debris (`rm -rf`) so no ghost directories remain.
- **Prune**: Run `pnpm wt:prune` to automatically dismantle worktrees whose branches have already merged into `origin/develop` and clean up orphaned ghost directories.
- **Keep root on develop**: The repository root tracks `develop` (`git checkout develop && git pull origin develop`). Always isolate feature and fix work in dedicated worktrees via `pnpm wt:new`.
- **Sub-agents**: Never run concurrent implementing sub-agents in the same worktree. Each sub-agent requires its own dedicated worktree. Read-only sub-agents (review, research) must not mutate branches or worktrees.

### Issue tracker

GitHub Issues via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context layout: root `GLOSSARY-MAP.md` points to the Shared root `GLOSSARY.md` and one `packages/<context>/GLOSSARY.md` per bounded context; system-wide ADRs in `docs/adr/`. See `docs/agents/domain.md`.

### Architecture guardrails

Before changing schemas, migrations, cross-context imports, or public package exports, read `docs/agents/architecture-guardrails.md` (9-schema map, `ON DELETE RESTRICT` cross-schema FK contract, L0–L7 context DAG, Discard-and-Regenerate migration protocol, and 7-layer CI gate).

### Next.js version

`frontend/dashboard` and `frontend/storefront` pin a Next.js version newer than training data, with breaking API/convention changes. pnpm installs `next` only inside each app, so `node_modules/next` does not exist at the repo root. Before writing Next.js-specific code, read `frontend/dashboard/node_modules/next/AGENTS.md` and the bundled docs it points to (`frontend/dashboard/node_modules/next/dist/docs/`; the storefront has identical copies) rather than relying on memory.

**The server/client boundary is Next.js's job.** Never fix a client-bundle leak in `backend`, `db` or `packages/*` (no `server-only` there, no entry splitting for bundlers). Put `import 'server-only'` as the first import of a server-side app module (the `src/data/**/queries.ts` layer); a Client Component that reaches it fails the build. See `server-and-client-boundary.md` and `data-security.md` under `dist/docs/01-app/02-guides/`, and "Preventing environment poisoning" in `dist/docs/01-app/01-getting-started/05-server-and-client-components.md`.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
