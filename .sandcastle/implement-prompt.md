# TASK

Fix issue {{TASK_ID}}: {{ISSUE_TITLE}}

Pull in the issue using `gh issue view <ID>`. If it has a parent PRD, pull that in too.

Only work on the issue specified.

Work on branch {{BRANCH}}. Make commits and run tests.

# CONTEXT

Here are the last 10 commits:

<recent-commits>

!`git log -n 10 --format="%H%n%ad%n%B---" --date=short`

</recent-commits>

# EXPLORATION

Explore the repo and fill your context window with relevant information that will allow you to complete the task.

Pay extra attention to test files that touch the relevant parts of the code.

# EXECUTION

If applicable, use RGR to complete the task.

1. RED: write one test
2. GREEN: write the implementation to pass that test
3. REPEAT until done
4. REFACTOR the code

# FEEDBACK LOOPS

Before committing, run `pnpm type-check`, `pnpm lint` and `pnpm test` to ensure they pass. (`pnpm lint` applies auto-fixes; include them in your commit.)

# COMMIT

Make a git commit. The commit message must:

1. Use a Conventional Commits header, e.g. `feat(orders): add bulk cancel (#{{TASK_ID}})`
2. Include task completed + PRD reference
3. Key decisions made
4. Files changed
5. Blockers or notes for next iteration

Keep it concise.

# THE ISSUE

If the task is not complete, leave a comment on the issue with what was done.

Do not close the issue - this will be done later.

Once complete, output <promise>COMPLETE</promise>.

# FINAL RULES

ONLY WORK ON A SINGLE TASK.

# FINDEG RULES

- Read and follow `AGENTS.md` and the root `CODING_STANDARDS.md` before changing code.
- You are already in an isolated worktree on branch {{BRANCH}}, created by Sandcastle. Never run `pnpm wt:new` (or `wt:rm` / `wt:prune`). Do not rename this branch and do not fetch or merge `develop` yourself: the AGENTS.md branch-naming and sync-with-develop steps do not apply to `sandcastle/*` branches.
- Commit messages follow Conventional Commits (`type(scope): subject`); commitlint enforces this in a husky hook.
- Never commit `node_modules/` or `.pnpm-store/`.
