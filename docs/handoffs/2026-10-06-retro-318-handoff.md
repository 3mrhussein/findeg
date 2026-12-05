# Handoff: validate the #318 retro candidates before fixing anything

**Repo:** `/Users/amr/projects/findeg` (GitHub `3mrhussein/findeg`)
**Written:** 2026-10-06, at the end of the session that implemented #318.

## Your job

The previous session ran `/retro` and produced the candidate list below. You do not implement anything yet. For each candidate:

1. **Re-check the evidence first-hand.** The commands are listed with each candidate. Treat this doc as leads, not facts.
2. **Decide whether it's worth fixing.** Compare how often it bites and what it costs when it does with the cost of the fix. "Leave it" is a valid outcome.
3. **Assess the impact of the recommended fix** on these dimensions:
   - **Other agent flows that load or depend on the file.** Name the skills and flows, e.g. `/implement`, `/implement-spec`, `/code-review`, `/triage`, `/to-tickets`, `/wayfinder`, the bot PR review in `.github/workflows/bot-claude-review.yml`, and Codex, which reads `AGENTS.md`.
   - **Context load:** always-loaded lines (`AGENTS.md`, skill descriptions) cost tokens every turn. A pointed-at doc costs only when it's read.
   - **Token consumption per run:** does the fix save round trips or add reads?
   - **Workflow state:** see "Where things stand" below. Some fixes collide with in-flight work.
   - **Durability:** will the fix survive a skills re-sync or a re-run of `setup-matt-pocock-skills`? Candidate 2 shows a fix that didn't.
   - **Risks, good effects and bad effects:** list each.
4. **Validate the recommendation with the owner (Amr) using `/grill-with-docs`.** The request called this "triage-with-doc". No skill of that name exists; `grill-with-docs` (grilling plus domain-modeling) is the closest match. `/triage` is for incoming issues, so don't use it here. Record any decision that's hard to reverse as an ADR, as grill-with-docs does.

**Done when** every candidate has a verdict (fix / change the fix / leave it) agreed with Amr, each verdict lists its impacts and risks, and the agreed fixes are written down as tickets or a short plan. Only then implement.

## Where things stand

- **#318 (retire the old CI workflows, rename the bot workflows):** implemented in [PR 331](https://github.com/3mrhussein/findeg/pull/331) into `develop`, head `ci/retire-old-workflows`. All checks passed, but it was **not merged** when this was written: the auto mode permission check blocked turning on auto-merge, and Amr was going to merge it himself. Check `gh pr view 331 --json state` before assuming either way.
- **Parent spec:** #312. Its remaining tickets: #319 (ready-for-human; its ADR is [PR 330](https://github.com/3mrhussein/findeg/pull/330)), plus #320, #321, #322 and #323, which are still blocked.
- **`develop`** is now the default branch. Feature PRs squash-merge into `develop`; `develop → main` uses merge commits only. Amr questioned this and then agreed with the spec; the reasoning is in #312 under "Merge commits on `main` are load-bearing".
- **Post-implement mode** is `ask` (`node scripts/implement-pr-mode.mjs`).
- **Untracked `scripts/wizards/`** in the main checkout belongs to Amr. Leave it alone.

## Candidates, most severe first

### 1. The tracker doc's "read an issue" command drops the issue body (information access)

- **Evidence:** `docs/agents/issue-tracker.md` gives `gh issue view <n> --comments` both for "Read an issue" and for "fetch the relevant ticket". Outside a terminal (when an agent runs it), gh prints **only the comments**. `gh issue view 318 --comments` printed nothing, because #318 has no comments; for #312 it printed only the amendment comment.
- **Recommended fix:** `gh issue view <n> --json title,body,labels,comments --jq '.title, .body, (.comments[].body)'`.
- **Weigh:**
  - `setup-matt-pocock-skills` generates this file, so a re-run may overwrite the edit. Check its SKILL.md.
  - Other readers: `AGENTS.md` points here, and `.agents/skills/code-review/SKILL.md` step 2 fetches specs through it.
  - Worth checking whether the bot review prompt (`.agents/skills/bot-pr-review/SKILL.md`) hits the same trap.

### 2. `/implement` lost its PR step: a skills re-sync silently reverted it (navigation, durability)

- **Evidence:**
  - Commit `d5bb4fce` (2026-10-02) added a final step to `.agents/skills/implement/SKILL.md`: run `node scripts/implement-pr-mode.mjs`; `auto` pushes and opens a PR, `ask` asks first.
  - Commit `a31a00bb` (2026-10-05, "configure agent skills for glossary docs") deleted it. That looks like a re-sync from upstream `mattpocock/skills`, since `skills-lock.json` pins `implement` to the upstream path and hash.
  - The script's own header still says the `implement` skill reads it.
  - With the step gone, the agent fell back to its harness default and offered a **draft** PR, which Amr had to question. Nothing in the flow calls for a draft; only `/implement-spec` uses one, as an integration-branch placeholder.
- **Recommended fix (to validate):** don't re-add the step to the vendored skill alone, because the next sync deletes it again. Options to weigh:
  - (a) A one-line pointer in `AGENTS.md`. This costs context load every turn.
  - (b) A repo-owned skill or doc that the vendored skill can't overwrite, e.g. extend `.agents/skills/post-implement`. But that skill is user-invoked, so the agent never sees its description.
  - (c) Re-add it to the vendored skill and stop or protect re-syncs, e.g. a check that fails when the step is missing.
  - (d) A Stop hook.
  - Whatever wins should also say: open a ready PR, not a draft, into `develop`, with the body written using `/pr`.
- **Weigh:** the same overwrite risk applies to every local edit of a vendored skill. List the other local edits first: diff each `.agents/skills/*` against its `skills-lock.json` source hash.

### 3. "What's the next ticket?" has no documented query (tool economy)

- **Evidence:** the agent looped `gh api repos/{owner}/{repo}/issues/$n` over #312–#324 to read `issue_dependencies_summary.blocked_by`. The tracker doc only defines a frontier query for wayfinder maps.
- **Recommended fix:** add a "Next ticket" operation to `docs/agents/issue-tracker.md`: open `ready-for-agent` issues, drop any with an open blocker, and prefer the active spec's children, lowest number first. A small script may be cheaper than prose.
- **Weigh:**
  - Same regeneration risk as candidate 1.
  - Is the per-run saving (about 2–3 tool calls) worth the extra lines in a doc several skills read?

### 4. No automated check for references to workflow files that no longer exist (automated check)

- **Evidence:** in #318, a manual grep was the only thing that found the stale mentions of renamed and deleted workflows, e.g. `README.md` described `backend-validation.yml` in detail.
- **Recommended fix:** a `node:test` file under `scripts/`, which `pnpm test:scripts` runs in the `Unit tests` CI job. It would find every `.github/workflows/<file>.yml` path in tracked text files and assert the file exists. Prior art: `scripts/ci-policy/policy.test.mjs`.
- **Weigh:**
  - It can't catch display names.
  - Exclude `CHANGELOG.md` and `.claude/worktrees/`.
  - Could it generalise to all repo-relative paths in docs, and would that be too noisy?
  - It adds about 1s to CI.

### 5. `enable-auto-merge` merge method vs `develop`'s squash convention (new, found while writing this handoff)

- **Evidence:**
  - `.agents/skills/enable-auto-merge/SKILL.md` always runs `gh pr merge <n> --auto --merge`, which is a merge commit.
  - #312 says feature PRs squash into `develop`, and only sync PRs use merge commits.
  - The skill is user-invoked only, so the agent didn't reach for it.
  - It came up because enabling auto-merge was blocked by the permission check; the session tried squash through `mcp__ccd_pr__set_auto_merge`.
- **Recommended fix:** choose the method from the base branch: squash into `develop`, merge commit into `main`.
- **Weigh:** this ties a skill to branch policy that already lives in `scripts/ci-policy/policy.mjs`. Should the skill read it from there, so the policy stays in one place?

### 6. Repo-wide grep is cluttered by about 47 stale worktrees (tool economy)

- **Evidence:** `git worktree list` shows about 47 entries under `.claude/worktrees/`, many for merged PRs. A plain `grep -r` returned dozens of stale workflow copies. The dedicated search tool already skips them through `.git/info/exclude`.
- **Recommended fix:** Amr prunes the merged ones (`git worktree remove`). The agent can list candidates whose branch is merged and which have no unpushed commits.
- **Weigh:** some may hold unpushed work. Amr decides; never remove them automatically.

### 7. No `CODING_STANDARDS.md` (coding standards)

- **Evidence:** the `/code-review` standards reviewer pieced rules together from `AGENTS.md`, ADR-0002 and `writing-for-agents`, plus its built-in code-smell checklist.
- **Recommended fix:** create the file only when the first real judgement-call rule appears. Candidate rule: workflow display names use `<Group> · <Variant>` (`CI · Release`, `Bot · Claude review`).
- **Weigh:** probably leave it for now; check whether `/code-review` behaves differently with an empty or missing file.

### Settings note (not a fix)

The auto mode permission check blocked `mcp__ccd_pr__set_auto_merge`. Allowing it is Amr's call, through a permission rule in Claude Code settings. Don't change it for him.

## References

- Spec and tickets: #312, #318, #319, #320–#323; [PR 330](https://github.com/3mrhussein/findeg/pull/330) (ADR); [PR 331](https://github.com/3mrhussein/findeg/pull/331) (#318).
- Files: `docs/agents/issue-tracker.md`, `.agents/skills/implement/SKILL.md`, `.agents/skills/post-implement/SKILL.md`, `scripts/implement-pr-mode.mjs`, `skills-lock.json`, `.agents/skills/enable-auto-merge/SKILL.md`, `.agents/skills/code-review/SKILL.md`, `AGENTS.md`.
- Commits: `d5bb4fce` (PR step added), `a31a00bb` (PR step removed).
- Auto-memory: `/Users/amr/.claude/projects/-Users-amr-projects-findeg/memory/` (`MEMORY.md` index; `ci-release-flow-spec.md`).

## Suggested skills

- **`grill-with-docs`:** the validation interview with Amr, one candidate at a time. It also loads `grilling` and `domain-modeling`, which records ADRs.
- **`writing-for-agents`:** judge context load, pointer wording and no-ops for every fix that touches `AGENTS.md`, a skill or a doc.
- **`retro`:** the category definitions behind these candidates (navigation, automated checks, coding standards, tool economy).
- **`to-tickets`:** turn the agreed fixes into tickets with blocking edges.
- **`tdd`:** for candidate 4's check, once it's approved.
