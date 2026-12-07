# Sandcastle

Sandcastle works `ready-for-agent` issues in Docker sandboxes and opens one pull request per issue against `develop`. A spec's tickets are the exception: they are built on one spec branch and merged into it, with no PR of their own (see [Specs and tickets](#specs-and-tickets)). `main.ts` describes a run and its settings; [ADR-0021](../docs/adr/0021-sandcastle-docker-with-golden-linux-install.md) explains how sandboxes get their dependencies.

## One-time setup

1. **Docker runtime: Colima, not Docker Desktop.** Give its VM 6 CPUs and 12 GiB, enough for two sandboxes capped at 2 CPUs and 4 GiB each plus headroom:

   ```bash
   colima start --cpu 6 --memory 12 --disk 100 --vm-type vz --mount-type virtiofs
   ```

   To resize an existing VM, run `colima stop` first. `colima list` shows its size. A VM that is already running at a smaller size is resized this way, before the first run that needs the new size:

   ```bash
   colima stop && colima start --cpu 6 --memory 12
   ```

2. **Credentials.** Link `.sandcastle/.env` to the one file that holds them; `.env.example` lists the values. `pnpm wt:new` does this for new worktrees.

3. **Sandbox image.** Build it from this checkout. Sandcastle names it after the checkout's folder, and the build records a digest of `.sandcastle/Dockerfile` on it:

   ```bash
   pnpm sandcastle:image
   ```

   Rebuild it after every change to `.sandcastle/Dockerfile`. A run whose image was built from another Dockerfile stops at preflight.

## Preflight

Before any sandbox starts, a run checks the following on the host (`preflight.ts`). It prints every failed check with the fix, stops with exit code 1, and writes a `preflight` record to its run log. The run opens no sandbox, and reads no issue, when a check fails.

- **Claude token.** `CLAUDE_CODE_OAUTH_TOKEN`, or `ANTHROPIC_API_KEY`, is set and not empty. Sandcastle drops an empty key from the sandbox, so an empty value falls back to the host's environment, as it does.
- **Host GitHub credential.** `gh auth token` returns one, and `gh` can reach this repository with write access. Write access covers pushing, opening and editing PRs, and editing labels and comments. The check reads the repository's `permissions` object, which for a fine-grained token reflects the account's access to the repository, not each token scope.
- **Agents' GitHub token.** `GH_TOKEN` is set, and it can read issues, PRs and Actions runs. The agents only read: every write is made on the host, so the token needs read-only permissions (`.env.example` lists them, Actions included for a CI fix's logs).
- **Colima VM.** The `default` profile is running with at least the CPUs and memory the run needs: 6 CPUs and 12 GiB by default, which is two sandboxes' caps plus headroom. A smaller VM fails with the resize command above.
- **Sandbox image.** The image exists and its digest label matches `.sandcastle/Dockerfile`. A missing or stale image fails with `pnpm sandcastle:image`.

## Running

```bash
pnpm sandcastle
```

The first run on a host builds the golden install at `~/.cache/sandcastle/golden`, a cold install of about 7 minutes. Later runs bring it up to date with `origin/develop` in seconds, then clone it into each new worktree.

A run takes the host-wide lock at `~/.cache/sandcastle/run.lock` before it touches the tracker or any branch, and releases it when it ends. A second run stops at once, naming the lock.

## Ready for review

A standalone issue's draft PR is marked ready only when all three hold on the same head:

- **Review and gate.** The reviewer has run, and the harness's gate passes (type-check, lint and unit tests of the affected packages).
- **CI.** After the gate passes, the branch is pushed, and the required check `CI / Gate` on that commit passes. A red check goes back to the implementer's session as a follow-up, and the reviewer, the gate and CI run again, within the iteration cap.
- **Body.** The PR writer writes the body to `.sandcastle/pr-body.md` in the worktree, quoting the gate's and CI's results. The body must contain a closing line for the issue (`Closes #<issue>`, or `Fixes`/`resolves`, in any case; `#<issue>0` does not count). A body with a closing keyword for any other issue stays a draft, naming it: merging it would close that issue too. The host reads that file as data, only as a regular file of at most 256 KiB (a symlink or other non-regular file is rejected unread), and puts it in the PR, then marks the PR ready. The body is passed as a file, never in a command.

Once the PR writer has written the body, and before the host marks the PR ready, the host checks the head again. The branch's local head and its head on origin must both still be the commit CI checked. A head that moved after CI passed (the writer, or a push that did not land) keeps the PR a draft.

A PR that does not meet these stays a draft, and the run log names the reason: a failed gate, CI that is red or gives no result in time (an hour), a head that moved after CI checked it, or a body with no closing line for its issue. The run then fails.

## Specs and tickets

A spec is an issue with sub-issues. It is never picked. Its tickets are: each open, ready issue whose native parent is an open spec.

- **Spec branch.** `<type>/<spec-id>-sandcastle`, with the type chosen as for any issue. The first ticket of a spec creates it from `origin/develop` and pushes it.
- **Ticket branch.** `<type>/<ticket-id>-sandcastle`, forked from the spec branch. Its gate compares with the spec branch.
- **Merging.** When a ticket's gate passes, a merger agent in a sandbox on the spec branch merges the ticket branch and resolves any conflict. The harness then runs the gate on the spec branch, with no model. A failed gate goes back to the merger, within its cap of 3 iterations.
- **Closing.** Once that gate passes, the host pushes the spec branch, closes the ticket as completed with a comment that names the merge commit, and deletes the ticket branch. Its dependents are then eligible for the next run.
- **Reconciling.** A ticket whose branch on origin is already in its spec branch (its merge pushed, but its close failed) runs no agent: the host closes it as above, at the merge commit that brought it in, deletes its branch, and writes the spec PR as after a merge.
- **Failure.** A ticket whose gate or merge fails stays open, with the reason in the run log. The next run retries it from the updated spec branch.
- **Spec PR.** After the first ticket merges, the host opens one draft PR from the spec branch to `develop`, titled by the PR-title policy, with a body that starts `Closes #<spec-id>` and lists the spec's tickets with their state. Each later merge rewrites that list. A ticket title's closing keyword (`Closes #999`) is escaped (`Closes \#999`), so it renders without closing that issue. A re-run finds the open PR and updates it, so it never opens a second one.
- **Finishing.** When a merge closes the spec's last open ticket, the same merger finishes the spec, and its spec-gate, CI and PR-writer rows are the spec's, not the ticket's. The harness runs the spec gate on the spec branch (no model), pushes the branch, then waits for the required `CI / Gate` check on its head. A red gate or red CI goes back to the merger as a follow-up, within its cap of 3 iterations, and both run again. A spec finished by a later run has no merge in its sandbox, so its merger's session starts with the first such follow-up. When both pass, the PR writer writes the body from the gate's and CI's results and each ticket's merge commit, and the host checks the spec branch's head as for a standalone PR. The host reads the spec's sub-issues again just before it marks the PR ready: a ticket reopened or added during the gate or CI keeps the PR a draft, naming it. It also checks that the body has a closing line for the spec (`Closes #<spec>`, with the same keywords as a standalone PR), closes no other issue, and names every ticket. A ticket whose closing comment names a merge commit (`Merged into <spec branch> at <sha>.`) must have that commit in the body too; a ticket closed without such a comment (by its own PR before the spec branch existed, or by hand) needs only its number. Only then does the host mark the spec PR ready. Otherwise the PR stays a draft, with the reason in the run log (`spec-finish`), naming the missing tickets or merge commits.

Any run finishes a spec whose tickets are all closed, not only the one that merges its last ticket. A frontier run, and a manual run naming the spec, finishes an open spec whose tickets are all closed when its branch is on origin and its spec PR is missing or a draft. A missing PR is opened first, then the spec is finished as above. A spec whose PR is ready for review is skipped, and so is one with an open ticket. So is one another open PR closes (`open PR #n closes it`), and a frontier run skips one labelled `ready-for-human`, a spec handed to a human. A manual run names a spec as a spec: one with an open ticket is skipped with the reason (`n tickets still open`), and is never worked as an issue.

Tickets of one spec merge one at a time. A run with `SANDCASTLE_VARIANT` skips spec tickets, because a variant opens a PR and a ticket has none.

## Cycles

A run works down the ticket graph one layer per cycle. A cycle selects the frontier, works and publishes it, merges its tickets, then reads the frontier again: the tickets its merges unblocked start in the same run. `SANDCASTLE_CYCLES` caps the cycles, and defaults to 1, so a run works only the issues ready at its start:

```bash
SANDCASTLE_CYCLES=3 pnpm sandcastle
```

A cycle stops the run cycling when it reaches the cap, when no issue is ready (a ticket left open by a failed gate or merge keeps its dependents blocked), or after an agent error: a phase whose agent or check threw. Manual mode (`SANDCASTLE_ISSUES`) works its named issues in one cycle, each once: a number named again is dropped at its later places, the order of the rest kept, and the run prints `repeated issues dropped`. An invalid value stops the run before it starts. Each cycle's start (`cycle`, with its issues) and the reason cycling stopped (`cycle-stop`) are written to the run log. The run still posts one summary comment on each PR it touched, covering all its cycles.

## Resuming

Re-running Sandcastle after an interruption (a usage limit, an idle or worktree timeout, a crash) continues from what GitHub shows. No label is added for this.

| Work | How GitHub shows it | What the run does |
| --- | --- | --- |
| Standalone issue, not started | No Sandcastle branch | Starts from `develop` |
| Standalone issue, in progress | Its branch has a draft PR | Continues on that branch |
| Standalone issue, done | Its PR is ready for review | Skips it |
| Spec ticket, in progress | Open, with its branch pushed | Continues on that branch |
| Spec ticket, done | Closed | Skips it |
| Spec, done | Its PR is ready for review (every ticket is closed) | Skips it |
| Handed to a human | `ready-for-human`, with a comment | Off the frontier |

- **Other PRs.** An open PR that closes an issue keeps it off the frontier, except the issue's own Sandcastle draft.
- **Continuing.** A continued branch's type is read from the branch, not from the label. Its agent session is new, and it is given the PR's checklist (a ticket's is its spec PR's ticket list) and the branch's commits, newest first. Pushed commits are kept, and the existing PR is updated, never duplicated.
- **Errors.** After an agent error, the run launches no new sandbox and starts no later phase. A phase already running finishes. Every branch and draft PR stays in place, and the run exits 1. The affected issues are `interrupted` in the run log and the summary, which does not count them as failed runs.
- **Hand-over.** A frontier run counts each issue's failed runs from the run summaries on its PR and on the issue, each run once: an outcome of `failed` or `draft`. At `SANDCASTLE_FAILED_ATTEMPTS` (default 3) the run that makes the last failure replaces `ready-for-agent` with `ready-for-human`, and posts a comment that gives the last failure and the run log's path.

```bash
SANDCASTLE_FAILED_ATTEMPTS=2 pnpm sandcastle
```

## Run records and summaries

Every phase writes one record to `.sandcastle/logs/run-<time>.jsonl`, whether it is an agent call or a check. A phase record holds:

- **What ran.** The issue, the phase (`implementer`, `reviewer`, `gate`, `ci`, `pr-writer`, `merger`, `merge-gate`, `spec-gate`, `type-classifier`), the issue's branch and, for a ticket, its spec branch. The type classifier runs before a branch is chosen, so its branch is `null`; it writes a record only when a model chose the type, not when a label or branch gave it. A gate, CI check or after-merge gate also holds its pass number.
- **Model and effort.** The model and the effort the call ran with; both are `null` for a check, which runs no model.
- **Time.** The start, the end and the duration.
- **Agent use.** The iterations the call ran, the completion signal it emitted, and the token use of each iteration: input, cache read, cache write and output.
- **Decisions.** A `resume` (a failed gate or CI check goes back to the implementer's or merger's session) or a `hand-over` (the PR writer, or the merger, takes the branch on), each with its reason.
- **Outcome.** How the phase ended, with its detail: the gate's exit code, CI's conclusion, or the error that stopped it. The type classifier's outcome is the type it chose, or `no-type` with the answer it gave.

Skips, selections, per-issue outcomes, hand-overs and the spec PR writes are records of their own. Each agent's stream of text and tool calls is also logged: a file per call under `.sandcastle/logs/`, and an `agent-event` record for each text and tool call in the run log.

**Summary comment.** Each run posts one comment on each PR it touched: a standalone issue's PR, a spec's PR for its tickets, or a spec's PR for a spec the run finishes, with the spec's finish outcome (`ready`, `draft` or `failed`) and its phases. An issue with no PR to post on (a standalone issue before its first push, a ticket before its spec's PR exists) gets its comment on the issue itself. Every summary carries the run's id, so a run is counted once. It lists each issue's outcome, then a row per phase with its model, outcome, duration, tokens and decision, and the run's total. A failed post fails the run, and its record is `pr-summary` (or `issue-summary`, on an issue) with the reason. The comments replace the implementer's comments on the issue, which it no longer writes.

## Models

Each role's model and effort are set in one place, `agents.ts`. The implementer's can be switched for one run, as the comparison arm, without a code change:

```bash
SANDCASTLE_IMPLEMENTER_MODEL=claude-sonnet-5-5 SANDCASTLE_IMPLEMENTER_EFFORT=high pnpm sandcastle
```

Both are optional. An empty value counts as unset, and an invalid one stops the run before it starts. The model and effort of every phase are in its record, and the run's first line names the implementer's.

## When something is stuck

- **"Another Sandcastle run holds the lock".** A run stopped while it held the lock. If no other run is going, remove `~/.cache/sandcastle/run.lock`.
- **"Another run is preparing the golden install".** A run stopped while it held the lock. If no other run is going, remove `~/.cache/sandcastle/golden.lock`.
- **A preflight check failed.** The message names the check and the fix. Preflight runs first and stops the run, so nothing is left behind to clean up.
- **"The sandbox image ... does not match".** Run `pnpm sandcastle:image`.
- **A worktree setup that times out.** It is retried once, then the run reports the timeout. The branches are fetched before any sandbox opens, and a slow fetch fails in about 10 s (`fetch.ts`), so a slow link rarely reaches that timeout.
- **A broken golden install.** Remove it and let the next run rebuild it:

  ```bash
  rm -rf ~/.cache/sandcastle/golden && git worktree prune
  ```
