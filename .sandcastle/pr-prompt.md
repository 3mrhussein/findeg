# TASK

Write the pull request body for branch `{{BRANCH}}`, which works issue #{{TASK_ID}}. A human reviewer reads it to decide whether to accept this PR on its own.

{{VARIANT_NOTE}}

# CONTEXT

## Issue

!`gh issue view {{TASK_ID}} --json title,body --jq '"# " + .title + "\n\n" + .body'`

## Commits on this branch

!`git log {{BASE}}..{{BRANCH}} --format='%h %s%n%n%b'`

## Files changed

!`git diff --stat {{BASE}}...{{BRANCH}}`

# RULES

- Follow the template and section rules in `.agents/skills/pr/SKILL.md`. Read it first.
- Start the body with `Closes #{{TASK_ID}}` on its own line.
- In Evidence, cite only checks you can see passing: run `pnpm type-check`, `pnpm lint` and `pnpm test` for the packages this branch touches, and quote their results. Never claim a check you did not run.
- State any acceptance criterion from the issue that the branch does not meet.
- Do not change, commit or push code. Do not run `gh pr create`: Sandcastle opens the PR.

# OUTPUT

Output only the body, in Markdown, wrapped in `<pr-body>` tags:

<pr-body>
Closes #{{TASK_ID}}

## Summary
...
</pr-body>
