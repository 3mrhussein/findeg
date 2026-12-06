---
status: accepted
---

# Sandcastle runs in Docker, with a golden Linux install

Sandcastle sandboxes are Linux containers. Each sandbox mounts its git worktree from the macOS host, so the host's `node_modules` (macOS binaries) are no use in it. Until now each sandbox ran a full `pnpm install` against a shared host store. That took minutes per issue, and parallel sandboxes timed out on the registry (runs 1–6, spec #569). Decided by the maintainer on 2026-12-05 for #577, replacing the timed spike against `seatbelt()` that the research (#568, R6) proposed.

## Decision

Sandcastle stays on Docker, running in a Colima VM, and new sandboxes start from a **golden install**: one Linux `node_modules` for the latest `develop`, kept on the host.

- **The golden install** is a detached git worktree of `origin/develop` at `~/.cache/sandcastle/golden`, shared by every checkout of the repo. Its dependencies are installed inside the sandbox image, at `/home/agent/workspace`, the container path every sandbox mounts its worktree at. pnpm writes that absolute path into the `.bin` shims, so a copy only works at the same path.
- **Prepare.** At the start of each run that has work, a short-lived container from the sandbox image moves the golden worktree to `origin/develop` and runs a frozen-lockfile install against the host's pnpm store. It is incremental: about 3 s when the lockfile has not changed. A lockfile change on `develop` is picked up by the next run with no manual step. A lock folder keeps two runs from preparing at once.
- **Clone.** For each new worktree, a host `onWorktreeReady` hook copies every `node_modules` folder from the golden install with copy-on-write (`cp -cR` on APFS). A reused worktree keeps its own.
- **Confirm.** The sandbox's install hook runs `pnpm install --offline --frozen-lockfile`, which only confirms the copy: about 2.5 s, with no network. A branch whose lockfile differs from `develop`'s fails offline and falls back to an online install.

Sandboxes no longer mount the host's pnpm store, and the network-retry flags that covered parallel cold installs are gone. Only the prepare container mounts the store.

## Rejected options

- **`seatbelt()`**, Sandcastle's native macOS sandbox. It needs no image or VM and would use the host's own `node_modules`. Its containment is weaker than a VM, and its network is open, including the host's localhost, where a local Postgres may hold real data.
- **Baking dependencies into the image.** The worktree bind-mount at `/home/agent/workspace` hides anything the image put there, and the image would need a rebuild for every lockfile change.
- **Copying the host's `node_modules`** (Sandcastle's `copyToWorktree`). Those are macOS binaries, and the copy exceeded Sandcastle's 60 s timeout.
- **A long-running orchestrator container** that installs and serves sandboxes. It would need the Docker socket, which is root on the host.

## Consequences

- Sandbox setup is a ~30 s host clone plus a ~3 s offline confirm, instead of a multi-minute install that needed the registry. The first prepare on a host is a cold install (about 7 minutes); later ones are incremental.
- `cp -cR` clones file by file (about 58k files). A single `clonefile(2)` call on each folder measured about 2 s, but needs either an interpreter macOS does not ship or a raw syscall number, so it is not used.
- The golden install is built with the image of the checkout that runs Sandcastle. Checkouts whose Dockerfiles differ in Node version share one golden install; sharing one image across worktrees is #587.
- The host runs Colima. Its VM must fit two capped sandboxes (2 CPUs, 4 GiB each) plus headroom: see `.sandcastle/README.md`.
