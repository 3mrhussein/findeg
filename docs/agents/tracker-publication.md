# Tracker publication: investigation and checked publisher (R04, #492)

This note records what was verified about how issue bodies are written today, what
risk remains, and how `scripts/tracker-publish.mjs` protects bulk body updates.

## Observed facts (verified in this repo)

- `docs/agents/issue-tracker.md` documents direct `gh` mutations only: `gh issue create`,
  `gh issue edit`, `gh issue comment`, `gh issue close`, and `gh api` for dependencies.
  Nothing in the guidance reads a body back or compares it before writing.
- Before this change, no repository script (`scripts/`, `.github/scripts/`) performed
  issue body writes. The only `gh issue`/`gh api` references under `scripts/`-adjacent
  paths were in agent skill docs and `docs/agents/issue-tracker.md`.
- `gh` 2.106.1 supports the flags the publisher uses: `gh issue view <n> --repo <r> --json body`
  and `gh issue edit <n> --repo <r> --body-file <file>`.

## Historical risk (not verified here)

- The retrospective report (R04, D1 source) says a temporary publisher checked 44 bodies
  before writing them sequentially, leaving a window in which another writer could change a
  later body. No overwrite was demonstrated, and that script is not available as evidence.
  Treat the race as a plausible historical risk, not an observed incident.

## Platform capabilities (not verified)

- No verified compare-and-swap for issue body updates was found. This run did not confirm that
  GitHub honours a conditional precondition (for example `If-Match`) on issue updates, so the
  publisher does not assume one. Do not describe the publisher as atomic.

## What the publisher does

`node scripts/tracker-publish.mjs <plan.json> --journal <journal.jsonl> [--dry-run]`

Plan entries are `{ "repo", "number", "preimage", "body" }`, where `preimage` is the body
the operator reviewed and approved. For each target, in order:

1. If the journal already verified (or found already equal) the same next body, skip it.
2. Re-read the live body immediately before writing.
3. If it equals `body`, record a no-op and make no write.
4. If it matches neither `preimage` nor `body`, record `drift`, refuse to write, and halt the run.
5. Journal `intent`, write with `gh issue edit --body-file`, then journal `written`.
6. Re-read and compare with `body`. Record `verified`, or `verify-failed` and halt.

Journal lines are JSON, appended and fsynced per event. A torn final line is ignored.
Resume relies on the live read, so an interrupted run is recovered by re-running the same plan.

## Residual limits

- The re-read and write are separate calls. A writer that changes the body between step 2 and
  step 5 is not detected before the write. Step 6 detects it afterwards, but cannot undo it.
  The window is narrowed, not closed.
- Body comparison is exact string equality. If GitHub normalises line endings or whitespace, a
  body may read back as different and be reported as `verify-failed`. Keep bodies LF-only.
- Live verification against GitHub is not covered by the fixture tests (they use a
  deterministic fake remote). Run it separately against a disposable target if needed.

## Tests

`pnpm test:tracker-publish` (`node --test scripts/tracker-publish.test.mjs`) covers changed
preimages, no-op writes, partial failure with resume, an ambiguous write that landed,
interrupted intent recovery, read-back mismatch, dry-run, plan validation and the gh argument
shape.
