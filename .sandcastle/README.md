# Sandcastle

Sandcastle works `ready-for-agent` issues in Docker sandboxes and opens one pull request per issue against `develop`. `main.ts` describes a run and its settings; [ADR-0021](../docs/adr/0021-sandcastle-docker-with-golden-linux-install.md) explains how sandboxes get their dependencies.

## One-time setup

1. **Docker runtime: Colima, not Docker Desktop.** Give its VM 6 CPUs and 12 GiB, enough for two sandboxes capped at 2 CPUs and 4 GiB each plus headroom:

   ```bash
   colima start --cpu 6 --memory 12 --disk 100 --vm-type vz --mount-type virtiofs
   ```

   To resize an existing VM, run `colima stop` first. `colima list` shows its size.

2. **Credentials.** Link `.sandcastle/.env` to the one file that holds them; `.env.example` lists the values. `pnpm wt:new` does this for new worktrees.

3. **Sandbox image.** Build it from this checkout. Sandcastle names it after the checkout's folder:

   ```bash
   pnpm exec sandcastle docker build-image
   ```

## Running

```bash
pnpm sandcastle
```

The first run on a host builds the golden install at `~/.cache/sandcastle/golden`, a cold install of about 7 minutes. Later runs bring it up to date with `origin/develop` in seconds, then clone it into each new worktree.

## When something is stuck

- **"Another run is preparing the golden install".** A run stopped while it held the lock. If no other run is going, remove `~/.cache/sandcastle/golden.lock`.
- **A broken golden install.** Remove it and let the next run rebuild it:

  ```bash
  rm -rf ~/.cache/sandcastle/golden && git worktree prune
  ```
