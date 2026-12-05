# Sandcastle setup and software-factory practices

Investigation · 6 December 2026 · sources accessed 2026-12-06

**Bottom line: most of the time and tokens in runs 1–6 went to checks run by agents inside an undersized VM, not to coding.** Run 6 spent about 2 h 45 min on one small issue (#492). The first implementation commit landed after 57 min. The remaining time went to agents re-running repo-wide `type-check`/`lint`/`test` in a 2-CPU, 4 GiB VM until it ran out of memory or hit a timeout. GitHub CI then ran the whole gate for the same branch in 2 min 38 s ([E1], [E2]).

The highest-impact changes are: move checks out of the agents and into the harness and CI; give the VM and each sandbox enough memory and a concurrency cap; and replace the Opus planner with a deterministic GitHub frontier query. #562 (push and draft PR) and #563 (resume) are the right ideas and stand with small changes. #561 should drop the LLM planner rather than keep it. Before anyone builds #560, it should first make a decision between a golden Linux install and Sandcastle's native macOS sandbox, `seatbelt()`.

This note changes no code, tickets or PRs. Every claim cites a source from the [Sources](#7-sources) list. Repo evidence is marked `[E*]`, and anything not verified is marked **unverified**.

## 1. Question and scope

**Question:** what is the best setup for a Sandcastle (`@ai-hero/sandcastle`) AFK pipeline? Which software-factory practices make it smooth, reliable, fast and token-cost efficient? What should change in our setup and in #559–#563?

**In scope:**
- our `.sandcastle/` on `chore/sandcastle-onboarding` (PR #556), Sandcastle 0.18.0;
- spec #559 and tickets #560–#563;
- failures from runs 1–6 (#490–#493);
- first-party Sandcastle material (repo, docs, ADRs, issues, installed types and source);
- Matt Pocock's skills and articles;
- vendor docs for Claude Code, pnpm, Turborepo, Docker/Colima, git, `gh` and GitHub.

**Out of scope:** application code, and changing Sandcastle itself. The second is a #559 decision ([E6]).

**Environment facts found while researching:**
- **Docker runtime.** The host runs **Colima, not Docker Desktop**. Its VM has 2 CPUs, 4 GiB memory, `vmType: vz` and `mountType: virtiofs`. The host has 16 GiB and 12 logical CPUs (Intel i7-9750H) and runs macOS 26.7.1 ([E4]).
- **Sandcastle version.** Sandcastle 0.19.0 was released on 2026-12-05 ([S18]).

## 2. Recommendations, ranked

Ranked by combined effect on reliability, speed and token cost. "Effect" figures are estimates from run 6 unless marked as measured.

### R1. Take checks away from the agents: the harness and CI run the gate

- **Change.**
  - **Implementer.** It runs only targeted feedback: the tests it wrote, plus `turbo run <task> --affected` with `TURBO_SCM_BASE=origin/develop`.
  - **Harness.** After the reviewer, the harness runs the repo gate once with `sandbox.exec()` (no LLM tokens). The authoritative gate is the GitHub CI run on the pushed branch, which the harness can wait for with `gh pr checks --watch`.
  - **Failures.** A failed check is fed back to the implementer with `resume()`.
  - **Turbo cache.** It lives on a persistent host mount instead of the throwaway `/tmp/turbo-cache`, so unchanged packages hit the cache.
  - **PR writer.** It receives the check results as input and never runs checks.
- **Evidence.**
  - **Run 6 timings.**
    - The implementer ran from 20:07:47Z to 22:35Z over 3 iterations. Its logs show 114 "Agent idle for N minutes" lines and repeated exit-137 kills ([E1]).
    - The PR writer spent about 16 min re-running checks, then gave up on lint (280 s) and tests (580 s). PR #565's Evidence is incomplete as a result.
    - CI's Type check, Lint, Unit tests, Integration tests and Gate all passed between 22:53:23Z and 22:56:01Z ([E2]).
  - **Claude Code limits.** In `claude -p`, a foreground Bash command defaults to 2 min, with a maximum of 10 min. A background command defaults to 10 min when the prompt is passed as text ([S32]). Sandcastle's idle timeout defaults to 600 s ([S1]). Repo-wide checks that take longer than 10 min are therefore structurally hostile to an agent.
  - **Sandcastle APIs.** `Sandbox.exec()` returns the exit code without throwing ([S1]). `resume()` on `sandbox.run()` results arrived in 0.11.0 ([S3]).
  - **Turborepo.** `--affected`, `TURBO_SCM_BASE`, `TURBO_CACHE_DIR` and `TURBO_CONCURRENCY` are documented in turbo 2.11.9 ([S42]). Our CI already runs affected packages with restored caches ([E5]).
  - **Matt Pocock.** For truly AFK work, "a deterministic loop … is faster, cheaper, and more reliable, because no agent makes the orchestration decisions" ([S20]).
- **Effect.** It removes about 90 min of check churn and about 16 min of PR-writer time per issue. It also removes the token cost of two extra implementer iterations (context windows of 49k and 45k at their last call, [E1]). End-to-end time for an issue like #492 should fall from about 2 h 45 min to under 1 h (estimate).
- **Tickets.** This **un-defers** the item "harness-run checks with `turbo --affected` (or relying on CI)". Fold the CI wait into #562, since the draft PR already triggers CI: `ci.yml` runs on `opened`/`synchronize` with no draft filter ([E5]).

### R2. Size the VM, cap every sandbox, cap parallelism

- **Change.**
  - Raise Colima to about 6 CPUs and 10–12 GiB (`colima stop && colima start --cpu 6 --memory 12`).
  - Pass `docker({ cpus: 2, memory: "4g" })` per sandbox.
  - Run at most 2 issue sandboxes at once.
  - Set `TURBO_CONCURRENCY=2` and a `NODE_OPTIONS=--max-old-space-size` that fits the cap, through `docker({ env })`.
- **Evidence.**
  - **VM size.** The VM is 2 CPUs and 4 GiB, shared by every parallel sandbox ([E4]). Colima's default is 2 CPUs and 2 GiB, and it can be resized with `colima start --cpu --memory` ([S44]).
  - **Turbo default.** turbo's default concurrency is 10 ([S42]), so 15 `tsc` processes compete for under 4 GiB ([E1]).
  - **Sandcastle options.** `cpus` came in 0.6.0, and `memory` (a hard cap with no swap) and `pidsLimit` in 0.14.1 ([S3]).
  - **Matt's own runner** uses `MAX_PARALLEL = 4` ([S12]).
- **Effect.** OOM (exit 137) becomes impossible by construction rather than worked around with `--concurrency=1`. Checks run 2-wide rather than serially.
- **Tickets.** This **adds** a static version of the deferred "memory/token-budget scheduler": fixed caps now, and no dynamic scheduler.

### R3. Replace the LLM planner with a deterministic frontier query

- **Change.** One GraphQL query selects `ready-for-agent` issues with:
  - `issueDependenciesSummary.blockedBy == 0`;
  - `subIssuesSummary.total == completed`;
  - no assignee;
  - no open `closedByPullRequestsReferences` except our own `*-sandcastle` head.

  Order the result by issue number (the `/to-tickets` publishing order). The branch `type` comes from a label, or from the implementer's first Conventional Commit header, which exists before #562 opens the draft PR. Drop the Opus planner entirely.
- **Evidence.**
  - **The query works.** It returned every field for every ready issue in one call ([E3]). It also showed that the spec #559 has 4 sub-issues (excluded) and that #492 and #493 have open PRs.
  - **REST equivalents.** GitHub's REST API exposes `issue_dependencies_summary` ([S47]).
  - **Search qualifiers.** `is:blocked` works in `gh issue list --search`, but `has:sub-issues` was silently ignored. It returned every issue ([E3]). That GitHub help page does not document either qualifier ([S48]), so the search form is fragile and GraphQL is safer.
  - **Planner behaviour.** The planner inferred blocking from a "stacking policy" in comments, and declared #491 and #492 blocked when GitHub showed no native blocker ([E1]).
  - **Wayfinder's frontier** is exactly "open, unblocked, unclaimed" ([S22]).
  - **Matt Pocock** says a deterministic loop beats agent orchestration for AFK ([S20]).
- **Effect.** It saves one Opus call per run that ingests every ready issue's body and comments (36k context in the last planner run, [E1]). It also cuts 1–2 min and removes failure 9.
- **Tickets.** This **changes #561**. #559 and #561 keep "the LLM planner still orders the frontier and chooses each `type`". Remove that, or keep at most an optional Haiku tie-break.

### R4. Make GitHub the work log: push each commit, draft PR, one branch name

- **Change.** Do #562, with three refinements.
  - **One branch name.** Use the remote name (`<type>/<id>-sandcastle`) as the local Sandcastle branch too, not `sandcastle/issue-<id>`. Sandcastle's worktree-reuse fetch (`git fetch origin <branch>`) and resume then see the real branch.
  - **PR body as a file.** The PR writer writes the body to a gitignored file in the worktree, and the host reads it. This replaces parsing `<pr-body>` from stdout.
  - **Marking ready.** Mark the PR ready only after the reviewer has finished and CI is green.
- **Evidence.**
  - **Reuse fetch.** On reuse, Sandcastle fetches `origin <branch>` and fast-forwards only when that is safe ([S8], [S2]). Today that ref never exists on origin, because we push under a different name ([E5]).
  - **Structured output.** It is available only on top-level `run()`. `sandbox.run()` has no `output` option in 0.18.0 ([S1]).
  - **Matt's implement-spec** follows the same lifecycle: "opens a draft PR after the first merge… At the end it rewrites the PR body… and marks it ready" ([S20]).
  - **Other vendors.** Codex cloud similarly keeps per-task state outside the agent ([S50]).
- **Effect.** No work is lost when a run stops. Work is visible in real time on GitHub. CI runs per push (the CI wait in R1).
- **Tickets.** This **confirms #562** with the three refinements above. It also **un-defers** a narrow form of "structured output via files", for the PR body only.

### R5. Resume from GitHub state; never rely on in-process recovery

- **Change.** Implement #563 as specified, with these additions:
  - On any agent error, stop launching new sandboxes.
  - Leave the draft PR in place and exit.
  - On the next run, continue from the pushed branch with a fresh session, with the PR's checklist and commits as context.
  - Cap the implementer at about 5 iterations instead of 100.
- **Evidence.**
  - **Sandcastle's position.**
    - Sandcastle deliberately does not detect or retry provider limits ([S11]).
    - Matt: "Restarting cleanly is up to the orchestrator: for example, skip issues whose branch already has commits" ([S14]).
    - Keeping a failed run's session id is an open request (#1055, [S15]).
  - **Claude Code.** In `-p` runs, Claude Code's wait-for-reset is not offered: "Background sessions and `-p` runs: the menu row isn't available". A session limit is shared across all models, so switching model does not help ([S31], [S30]).
  - **Iteration caps.** Matt caps AFK iterations at "5-10 iterations for small tasks, or 30-50 for larger ones" ([S21]). His own runner uses the default of 1 implementer iteration per outer cycle ([S12]).
- **Effect.** A usage limit costs only waiting time, not work (failure 3).
- **Tickets.** This **confirms #563**. It adds the iteration cap and the "stop launching on first agent error" rule.

### R6. Decide the sandbox before building #560: `seatbelt()` versus a golden Linux install

- **Change.** Run a short spike on the two options before implementing #560.
  - **Option A: Docker plus a golden Linux install.** This is #560 as written. Implement the clone as a `host.onWorktreeReady` hook (`cp -cR <golden>/… <worktree>/…`), not with `copyToWorktree`. `copyToWorktree` copies a path from the host repo root, whose `node_modules` holds macOS binaries.
  - **Option B: `seatbelt()`, Sandcastle's native macOS sandbox (since 0.13.0).**
    - Copy the host's own `node_modules` with `copyToWorktree` (APFS clone), as Matt's templates do, then run an offline install.
    - Host and sandbox are then the same platform. Option B removes the Linux build, VM memory pressure, the bind-mount turbo-cache error and failure 5 entirely.
- **Evidence.**
  - **Seatbelt.** It runs the host's toolchain with no image or daemon. Its containment is "weaker than Docker Desktop's VM on macOS", and its network is open, including localhost ([S10], [S6]).
  - **Hooks.** The order is `copyToWorktree` → `host.onWorktreeReady` → sandbox ([S4]).
  - **APFS clone.** `copyToWorktree` uses `cp -cR` on macOS (since 0.5.6). Its timeout is `timeouts.copyToWorktreeMs`, default 60 s ([S2], [S3]). Our copy of the host `node_modules` exceeded 60 s ([E5]). APFS clones file by file, so the clone time must be measured (**unverified**).
  - **pnpm.** `enableGlobalVirtualStore` makes `node_modules` contain "only symlinks to a central virtual store" ([S41]), which would make any clone tiny. It is **untested** with our repo.
  - **Platform mismatch.** Sandcastle's own issue #745 (open) documents the Linux-in-container clobbering of macOS `node_modules` ([S17]).
- **Effect.** Option B removes three failure classes and most of #560's machinery. Option A keeps VM-grade isolation.
- **Tickets.** This **changes #560**: make the decision the first step. It also fixes an internal conflict. #559 says "dependencies are fetched when the image is built", while #560 rejects baking dependencies into the image and uses a golden worktree. Pick one.

### R7. Preflight on the host, fail before any agent starts

- **Change.**
  - Before the run, check on the host that `CLAUDE_CODE_OAUTH_TOKEN` and `GH_TOKEN` are non-empty. Check that `GH_TOKEN` works (`gh api user`) and has push and PR permissions.
  - Check that the VM has the expected CPUs and memory, and that the image matches the Dockerfile hash.
  - Exit with one clear message if any check fails.
- **Evidence.**
  - **Empty values.** In 0.18.0, `resolveEnv` replaces an empty `.sandcastle/.env` value with the host's `process.env` value. If both are empty, it **drops the key silently** ([S2]).
  - **gh.** `gh` exits 4 when "a command requires authentication" ([S46]).
  - **Prompt expansion.** It fails fast by design ([S9]). This is exactly the planner log of runs 1–4 ([E1]).
  - **Token permissions.** The token needs Contents and Pull requests read/write as well as Issues (0.14.1 changelog, [S3]).
- **Effect.** Failure 1 surfaces in under a second instead of after a sandbox start.
- **Tickets.** This **adds** a small item, which fits in #563's run start.

### R8. Make the worktree-reuse fetch fail fast instead of timing out

- **Change.**
  - Set `GIT_HTTP_LOW_SPEED_LIMIT`/`GIT_HTTP_LOW_SPEED_TIME` (for example 1000 B/s for 10 s) in the host process env.
  - Use the R4 branch name.
  - `git fetch origin develop <branch>` once on the host before creating sandboxes.
  - Keep the one retry.
- **Evidence.**
  - **Fixed timeout.** Worktree create/reuse runs under a fixed `WORKTREE_TIMEOUT_MS = 30_000`, which is not in `timeouts` ([S2]). This is reported in issue #924, which is open, with a "big monorepo on MacOS" comment ([S16]).
  - **A failed fetch is not fatal.** Sandcastle logs it and reuses the worktree ([S8]). Turning a slow fetch into a fast failure therefore turns a fatal timeout into a log line.
  - **git.** It aborts a transfer below `http.lowSpeedLimit` for longer than `http.lowSpeedTime`, and the `GIT_HTTP_LOW_SPEED_*` variables override both ([S45]). `origin` is HTTPS ([E5]).
- **Effect.** It removes failure 6. Our `dropEmptyWorktree` workaround becomes unnecessary.
- **Tickets.** This **adds to #563**, which already retries worktree timeouts.

### R9. Models, effort and per-invocation guards: measure, do not freeze

- **Change.**
  - **Lineup.** Treat the lineup as an experiment:
    - Planner: none (R3).
    - Implementer: A/B test Haiku 5.5 against Sonnet 5.5 at `medium`.
    - Reviewer: Sonnet 5.5 at `high`.
    - PR writer: Haiku 5.5, given facts (R1).
  - **Guards.** Add `maxTurns` and, as a runaway guard, `maxBudgetUsd` per invocation.
- **Evidence.**
  - **Claude Code docs.**
    - `medium` on Sonnet 5.5 "fits day-to-day engineering work with a clear scope, such as implementing a new feature".
    - `high` fits "work where verification matters".
    - Haiku is "for simple tasks".
    - All 5.5 models default to `medium` ([S34]).
    - "Sonnet handles most coding tasks well… Reserve Opus for complex architectural decisions" ([S30]).
  - **Sandcastle.** `maxBudgetUsd` and `maxTurns` arrived in 0.17.0 and apply per invocation ([S3], [S1]). The budget is a client-side list-price estimate ([S33]). How it behaves under a subscription login is **unverified**.
  - **Matt's runner** uses Opus for every role ([S12]). The scaffolded templates use Opus to plan and Sonnet to implement and review ([S13]).
- **Effect.** This is uncertain. Haiku's lower token price may be cancelled out by extra iterations: run 6 took 3. Measure it with R10.
- **Tickets.** This **changes #559's** "the model lineup also stays as it is". Keep the lineup as a configurable default, not a decision.

### R10. Record cost and decisions per phase

- **Change.**
  - Write one JSONL run record per issue phase, holding the duration, `IterationResult.usage` (input, cache-read, cache-write, output), iterations, the completion signal and the skip/resume decisions.
  - Post a short summary to the PR.
  - Capture stream events with `logging.onAgentStreamEvent`.
- **Evidence.** `IterationResult.usage` arrived in 0.5.2, `onAgentStreamEvent` in 0.5.4, and per-iteration context-window figures in 0.5.4 ([S3], [S1]).
- **Effect.** It makes R9 and the cost claims measurable.
- **Tickets.** This **confirms** #559 story 14 and extends it with token counts.

### R11. Upgrade to 0.19.0 (low priority)

- **What 0.19.0 adds:**
  - Env values no longer go on the `docker run` command line.
  - `runArgs` (for example `--init`).
  - `init` detects pnpm.
- **What it does not add:** a worktree timeout knob or structured output on `sandbox.run()` ([S3]).

## 3. Our setup against the recommended setup

| Concern | Ours (PR #556) | Recommended |
|---|---|---|
| Planning | Opus reads every ready issue's body and comments each run and infers a graph ([E5]) | GraphQL frontier: native blockers, sub-issues, assignees, open PRs. No LLM (R3) |
| Sandbox/deps | Docker on a 2 CPU / 4 GiB Colima VM. Cold `pnpm install` per sandbox from a shared store | Decide `seatbelt()` or a golden Linux install first (R6). Colima at 6 CPU / 12 GiB, caps per sandbox (R2) |
| Checks | Implementer, reviewer and PR writer each run repo-wide checks inside a 10-min Bash ceiling | Agent: targeted and `--affected`. Harness: one `exec` gate. CI: the authority (R1) |
| Models/effort | Opus / Haiku / Sonnet-high / Sonnet, fixed by the spec | No planner. Implementer A/B (Haiku against Sonnet-medium). Sonnet-high reviewer. Haiku PR writer (R9) |
| Iterations | Implementer `maxIterations: 100`. Outer `MAX_ITERATIONS = 1` | Implementer about 5, plus resume across runs. Outer loop re-queries the frontier (R5) |
| Review | Sonnet reviewer edits the branch; it does not run the gate | Keep. The gate runs after it (R1); the PR is ready only on green CI (R4) |
| Publishing | Push and `gh pr create` at the very end. Body parsed from stdout | Push per commit, draft PR from the first commit, body from a file, ready after review and CI (R4) |
| State/resume | In memory, one process, no resume | GitHub is the state; fresh session on the existing branch; stop on first agent error (R5) |
| Observability | Sandcastle run logs only | JSONL per phase with tokens, durations and decisions; PR summary (R10) |
| Cost | Opus planning each run; two to three redundant check passes per issue | No planner tokens, no check tokens, per-invocation `maxTurns`/budget guards (R1, R3, R9) |

## 4. Failure-by-failure analysis

1. **Empty tokens → `gh` exit 4 in the planner.**
   - **Root cause.** `resolveEnv` silently drops an empty key ([S2]). `gh` then runs unauthenticated and exits 4 ([S46]), and prompt expansion fails fast by design ([S9]).
   - **Fix.** Host preflight (R7). No planner (R3) removes this particular call site, but the implementer still needs `gh`.
2. **Parallel cold `pnpm install`s timed out.**
   - **Root cause.** Each sandbox did a full Linux install; the store was cold and the network shared.
   - **Fix.** Prebuilt dependencies: golden install or native copy (R6). Sandboxes then do an offline, frozen install. Vendors do the same: Copilot preinstalls "deterministically" ([S49]), and Codex caches a set-up container and runs a maintenance script ([S50]).
3. **The 5-hour limit stopped a run and lost everything.**
   - **Root cause.** All state lived in one process. `-p` runs do not auto-wait for the limit to reset ([S31]), and Sandcastle does not retry provider errors ([S11]).
   - **Fix.** Push per commit and resume from GitHub (R4, R5).
4. **`AgentIdleTimeoutError` at 600 s.**
   - **Root cause.** Long, silent repo-wide checks inside the agent. The idle timeout defaults to 600 s ([S1]).
   - **Fix.** Move the checks out (R1). Raising `idleTimeoutSeconds` to 1800 only hides the problem, and an agent's own Bash calls are capped at 10 min anyway ([S32]).
5. **Stray `.pnpm-store`, the no-TTY prompt and the turbo cache IO error.**
   - **Root cause.** Container-path versus host-path mismatches. pnpm defaulted its store into the worktree. The worktree's `.git` points at a host path, so turbo resolved its cache under `/Users/...` ([E5]).
   - **Fix.** Keep `CI=true` and an explicit store dir. Put the turbo cache on a persistent mount (R1). Under `seatbelt()`, paths are host paths, so this class of error disappears (R6, [S10]).
6. **`WorktreeTimeoutError` (30 s).**
   - **Root cause.** A hard-coded timeout around worktree create/reuse, including a network `git fetch` ([S2], [S16]). The fetched branch never exists on origin under our naming ([E5]).
   - **Fix.** R8.
7. **OOM (exit 137) under parallel turbo.**
   - **Root cause.** A 4 GiB VM shared by parallel sandboxes, each running turbo at concurrency 10 ([E4], [S42]).
   - **Fix.** R2. Do not fall back to `--concurrency=1`.
8. **Checks duplicated; the PR writer timed out.**
   - **Root cause.** The prompts tell the implementer and the PR writer each to run every check ([E5]). The reviewer ran only targeted tests in run 6 ([E1]).
   - **Fix.** One harness gate plus CI; the PR writer only reports facts (R1).
9. **The planner ignores native blockers, may pick a parent spec, and reads everything (tokens).**
   - **Root cause.** The prompt asks an LLM to infer dependencies from text ([E5]), which is the template's design ([S13]).
   - **Fix.** The deterministic frontier (R3).
10. **Run 6 took about 2 h 45 min for #492.**
    - **Root cause.** About 57 min of real work, then about 90 min re-running checks, about 16 min of PR-writer checks, and OOM/timeout loops ([E1]). CI needed 2 min 38 s ([E2]).
    - **Fix.** R1 and R2 together. R5's iteration cap bounds the worst case.

## 5. What Matt Pocock and Sandcastle recommend

This section covers only first-party material.

- **Run loop shape.** Matt's own runner ([S12]):
  - plans with an Opus agent;
  - runs at most 4 issues in parallel (`MAX_PARALLEL = 4`);
  - per issue: `createSandbox` with `copyToWorktree: ["node_modules"]` and an `onSandboxReady` install hook, then one implementer `run`, and a reviewer if the branch is ahead;
  - merges, then loops up to 10 times.
- **Templates.** `parallel-planner-with-review` uses the same shape, with an implementer of 100 iterations ([S13]). The templates' planner prompt infers blocking from issue text ([S13]).
- **Deterministic loops for AFK.** "For work that is truly AFK, a deterministic loop (Sandcastle, a shell script, a CI job) is faster, cheaper, and more reliable, because no agent makes the orchestration decisions" ([S20]).
- **Frontier staleness on GitHub.** The blocked-by count "only drops when a blocker *closes*" ([S20]). With one PR per issue, dependents wait until a human merges the blocker. This is a feature of our review gate.
- **Restarts.**
  - Sandcastle "doesn't detect or retry on provider limits… Restarting cleanly is up to the orchestrator: for example, skip issues whose branch already has commits" ([S14], [S11]).
  - Matt: "it's super unreliable for us to parse error messages from agent providers" ([S14]).
- **Worktree reuse.** Clean worktrees are reused and fast-forwarded from `origin/<branch>` only when that is safe. A failed fetch is non-fatal ([S8]).
- **Prompt expansion** fails fast, and "retry belongs at the layer that owns the parallelism (the orchestrator)" ([S9]).
- **Native sandboxes.** `seatbelt()` and `bwrap()` were added because Docker "need[s]… a VM on macOS… and an image that installs the… toolchain a second time". The trade-off is weaker containment on macOS ([S10]).
- **Ralph loop tips** ([S21], updated 8 January 2026):
  - "For AFK Ralph, always cap your iterations… 5-10 iterations for small tasks, or 30-50 for larger ones".
  - "The best setup blocks commits unless everything passes".
  - "The rate at which you can get feedback is your speed limit".
  - Use Docker sandboxes as "essential insurance against runaway agents".
  - On cost: "In AI coding, you have to pay to play" (Max 5x plan). The tip names no cheaper-model strategy.
- **Not read.**
  - Matt's X posts: x.com returned HTTP 402.
  - His YouTube videos "I Open-Sourced My Own AFK Software Factory" and "Sandcastle v1: Matt Pocock's Software Factory Pitch": the pages gave titles only, with no description or transcript.
  - A secondary wiki claims Matt uses "Sonnet for implementation, Opus for review" ([S60]). This is **unverified** and contradicted by his current `run.ts` ([S12]).

## 6. Conflicts and open questions

- **Agents check versus CI checks.** Matt's tips and template prompts make the agent run type-check and tests before committing ([S21], [S13]). That works for his small repos. In our monorepo, under `-p` Bash limits ([S32]) and a small VM, the same rule caused failures 4, 7, 8 and 10. Our answer: the agent runs targeted checks, and the harness and CI run the gate (R1).
- **LLM planner versus deterministic frontier.** Sandcastle's templates use an Opus planner ([S13]), but Matt's skills docs prefer deterministic loops ([S20]). The planner made sense before `/to-tickets` wrote native blocking edges ([S22]). We have those edges, so R3.
- **Haiku versus Sonnet for the implementer.**
  - Anthropic's docs reserve Haiku for "simple tasks" ([S34]).
  - Under a Claude subscription, the 5-hour window is "shared across all models" ([S30]).
  - Whether Haiku consumes the window more slowly per task is **unverified**. Measure it (R9, R10).
- **Containment versus simplicity on macOS.** `seatbelt()` is weaker than a VM, and its network includes the host's localhost ([S6], [S10]). This matters if a local Postgres or other service holds real data. Docker keeps the stronger boundary at the cost of #560's machinery.
- **The docs say Docker Desktop, but the host runs Colima.** The 4 GiB limit is Colima's VM setting ([E4]). Docker Desktop's "50% of host memory" default ([S43]) does not apply. #560's acceptance criteria and the onboarding docs should name Colima.
- **Subscription constraints.**
  - `--bare` is recommended for scripted runs and would cut startup context. It "doesn't use your subscription login" ([S33]), so it is unusable with `CLAUDE_CODE_OAUTH_TOKEN`.
  - Wait-for-reset is unavailable in `-p` ([S31]).
  - `maxBudgetUsd` is a list-price estimate ([S33]).
- **Sequencing.** #556 is a PR, so it cannot be a native blocker. #560–#562 show `blocked_by: 0` ([E3]), so a frontier run would pick them before Sandcastle exists on `develop`. Merge #556 first, or label the tickets `ready-for-human` until then.
- **CI per draft push.** CI triggers on every `synchronize` ([E5]). This costs Actions minutes per commit; whether superseded runs are cancelled is **unverified**. Marking a PR ready triggers the Claude auto-review bot ([E5]), a second reviewer after Sandcastle's own.
- **The turbo `--affected` caveat.** Root `package.json` and `configs/**` are global dependencies ([E5]). A change to either (as in #565) makes every package affected, so R1's gain is smaller for tooling PRs.

## 7. Sources

**Sandcastle (primary; owner: Matt Pocock / AI Hero)**
- [S1] Installed `@ai-hero/sandcastle` 0.18.0 types: `dist/index.d.ts`, `dist/sandboxes/docker.d.ts`, in the `chore-sandcastle-onboarding` worktree. Primary.
- [S2] Installed 0.18.0 source: `dist/chunk-6W6QEGUY.js` (`WORKTREE_TIMEOUT_MS`, reuse fetch, `copyToWorktree` `cp -cR`), `dist/index.js` (`resolveEnv`). Primary.
- [S3] CHANGELOG, https://github.com/mattpocock/sandcastle/blob/main/CHANGELOG.md. Primary.
- [S4] Hooks guide, https://github.com/mattpocock/sandcastle/blob/main/docs/guide/hooks.md. Primary.
- [S5] Iterations guide, https://github.com/mattpocock/sandcastle/blob/main/docs/guide/iterations.md. Primary; consulted for background (completion and idle timeouts), not cited above.
- [S6] Sandbox providers guide, https://github.com/mattpocock/sandcastle/blob/main/docs/guide/sandbox-providers.md. Primary.
- [S7] Agent sessions guide, https://github.com/mattpocock/sandcastle/blob/main/docs/guide/agent-sessions.md. Primary; consulted for background (session capture and resume), not cited above.
- [S8] ADR 0003, https://github.com/mattpocock/sandcastle/blob/main/docs/adr/0003-reuse-worktree-by-default.md. Primary.
- [S9] ADR 0020, https://github.com/mattpocock/sandcastle/blob/main/docs/adr/0020-prompt-expansion-fails-fast.md. Primary.
- [S10] ADR 0024, https://github.com/mattpocock/sandcastle/blob/main/docs/adr/0024-native-sandbox-providers.md. Primary.
- [S11] Out of scope: provider error retry, https://github.com/mattpocock/sandcastle/blob/main/.out-of-scope/provider-error-retry.md. Primary.
- [S12] Matt's own runner, https://github.com/mattpocock/sandcastle/blob/main/.sandcastle/run.ts. Primary.
- [S13] Installed templates `dist/templates/parallel-planner-with-review/` (`main.mts`, `plan-prompt.md`). Primary.
- [S14] Issue #850, with Matt's comments, https://github.com/mattpocock/sandcastle/issues/850. Primary.
- [S15] Issue #1055 (open), https://github.com/mattpocock/sandcastle/issues/1055. Primary (user report).
- [S16] Issue #924 (open), https://github.com/mattpocock/sandcastle/issues/924. Primary (user report).
- [S17] Issue #745 (open), https://github.com/mattpocock/sandcastle/issues/745. Primary (user report and triage).
- [S18] Release v0.19.0, https://github.com/mattpocock/sandcastle/releases/tag/v0.19.0. Primary.

**Matt Pocock, other first-party material**
- [S20] `implement-spec` docs at commit `bc50b96`, https://github.com/mattpocock/skills/blob/bc50b96f580a93cca116eb00f8ccba17e9c97ab4/docs/engineering/implement-spec.md. Primary.
- [S21] "11 Tips For AI Coding With Ralph Wiggum", https://www.aihero.dev/tips-for-ai-coding-with-ralph-wiggum. Primary.
- [S22] Installed skills in this repo: `.agents/skills/wayfinder/SKILL.md`, `.agents/skills/to-tickets/SKILL.md`, `docs/agents/issue-tracker.md`. Primary (copies of mattpocock/skills).

**Anthropic (primary)**
- [S30] Manage costs effectively, https://code.claude.com/docs/en/costs.
- [S31] Interactive mode: wait for a usage limit to reset, https://code.claude.com/docs/en/interactive-mode.
- [S32] Tools reference (Bash timeouts, background time limit), https://code.claude.com/docs/en/tools-reference.
- [S33] Run Claude Code programmatically (`--bare`, JSON cost), https://code.claude.com/docs/en/headless.
- [S34] Model configuration (effort levels), https://code.claude.com/docs/en/model-config.
- [S35] Effective harnesses for long-running agents (26 November 2025), https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents. Consulted for background; not cited above.

**Tools and platforms (primary)**
- [S40] pnpm: Working with Docker, https://pnpm.io/docker. Consulted for background; not cited above.
- [S41] pnpm: node_modules settings, https://pnpm.io/settings/node-modules.
- [S42] Turborepo 2.11.9 docs, read from the installed `node_modules/turbo/docs` (`reference/run.mdx`, `reference/system-environment-variables.mdx`, `crafting-your-repository/constructing-ci.mdx`); online at https://turborepo.com/docs/reference/run.
- [S43] Docker Desktop settings, https://docs.docker.com/desktop/settings-and-maintenance/settings/.
- [S44] Colima README, https://github.com/abiosoft/colima.
- [S45] git-config `http.lowSpeedLimit` (local manual, git 2.50.1), https://git-scm.com/docs/git-config.
- [S46] `gh help exit-codes` (gh 2.102.0), https://cli.github.com/manual/gh_help_exit-codes.
- [S47] GitHub REST: issue dependencies, https://docs.github.com/en/rest/issues/issue-dependencies.
- [S48] GitHub: filtering and searching issues, https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/filtering-and-searching-issues-and-pull-requests.
- [S49] GitHub Copilot: customize the agent environment, https://docs.github.com/en/copilot/how-tos/use-copilot-agents/coding-agent/customize-the-agent-environment.
- [S50] OpenAI Codex: cloud environments, https://learn.chatgpt.com/docs/environments/cloud-environment.

**Secondary**
- [S60] Agent-brain wiki on Matt Pocock (third party), https://cussid-huaz.github.io/agent-brain/entities/ai/matt-pocock/. Secondary; its model claim is unverified.

**Repo evidence (primary, read 2026-12-06)**
- [E1] `.sandcastle/logs/*.log` in the `chore-sandcastle-onboarding` worktree: planner runs 1–6, and the #492 implementer, reviewer and PR writer.
- [E2] PR #565 `statusCheckRollup` and commits (`gh pr view 565`).
- [E3] A GraphQL frontier query and `gh issue list --search` qualifier tests on this repo. `gh api` for #559 and #563 dependency fields.
- [E4] `colima list`, `~/.colima/default/colima.yaml`, `docker info`, `sysctl hw.memsize hw.ncpu`, `sw_vers`.
- [E5] `.sandcastle/main.ts`, `*-prompt.md` and `Dockerfile` on `chore/sandcastle-onboarding`; `.github/workflows/ci.yml`, `ci-jobs.yml`, `bots.yml`; `turbo.json`; `git remote get-url origin`.
- [E6] Spec #559 and tickets #560–#563 (`gh issue view`).

**Not reachable**
- x.com/mattpocockuk: HTTP 402.
- YouTube video pages: title only.
- https://www.aihero.dev/ai-coding-dictionary/afk: HTTP 404.
