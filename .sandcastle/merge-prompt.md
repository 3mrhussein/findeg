# TASK

Merge branch {{TICKET_BRANCH}} into branch {{SPEC_BRANCH}}, which is checked out in this sandbox. The branch is the work of issue {{TASK_ID}}: {{ISSUE_TITLE}}.

The ticket's gate has already passed on its own branch. Your job is only the merge.

# MERGE

1. Run `git merge --no-ff {{TICKET_BRANCH}}` on {{SPEC_BRANCH}}. The merge commit keeps the ticket's history visible.
2. If there is a conflict, resolve it so that both sides' intent holds. Keep what the spec branch already has, and what the ticket adds. Do not drop either side's tests.
3. Check the merge with targeted feedback only: the tests of the packages whose files conflicted, or `pnpm exec turbo run <task> --affected` for one task (`TURBO_SCM_BASE` is already `origin/develop` here). Never run repo-wide `pnpm type-check`, `pnpm lint` or `pnpm test`.
4. Commit the merge with a Conventional Commits header, e.g. `merge: #{{TASK_ID}} into {{SPEC_BRANCH}}`, and leave the commit at the tip of {{SPEC_BRANCH}}.

If the conflict cannot be resolved safely, run `git merge --abort` and stop without a commit. The harness reports the failure and leaves the ticket open.

# RULES

- Do not push. The harness pushes the spec branch after the gate passes.
- Do not rewrite or delete history on {{SPEC_BRANCH}}, and do not change {{TICKET_BRANCH}}.
- Commit messages follow Conventional Commits (`type(scope): subject`); commitlint enforces this in a husky hook.
- Never commit `node_modules/` or `.pnpm-store/`.

Once the merge is committed, output <promise>COMPLETE</promise>.
