<!-- openwiki:v1 {"module":"infra/vps","sourcesHash":"db7958f854039a8560109affcac34ca6257bf5cf3f95f29ee73786d5f8d9b2ea","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["infra/vps/delta-app-lease.sh","infra/vps/deploy-release.sh","infra/vps/enable-agents.sh","infra/vps/enable-delta-runner.sh","infra/vps/enable-duet.sh","infra/vps/enable-guest.sh","infra/vps/enable-muse-agent.sh"]} -->
# infra/vps

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains bash scripts for deploying substrate releases on a VPS and provisioning per-surface tokens and systemd-managed services on that host.

## Interface

- `infra/vps/delta-app-lease.sh` takes no arguments and `exec`s `/root/.local/delta-svc.app/bin/delta-app` with `--database-dir /root/.local/share/delta --no-window --stdin-lease`, feeding stdin from `exec tail -f /dev/null`.
- `infra/vps/deploy-release.sh` is invoked as `deploy-release.sh <​tag>`, `rollback`, or `--dry-run` (anything else exits 2 via `usage`). It is also called by `infra/vps/enable-duet.sh` and `infra/vps/enable-muse-agent.sh` from their `deploy_clone` functions with `SUBSTRATE_DEPLOY_PREFLIGHT=enforce`. Behaviour is configured through many `SUBSTRATE_*` variables (for example `SUBSTRATE_RELEASE_ROOT`, `SUBSTRATE_HEALTH_URL`, `SUBSTRATE_DEPLOY_PREFLIGHT`, `SUBSTRATE_DEPLOY_GATE`).
- `infra/vps/enable-agents.sh` accepts `[--user NAME] [omp] [claude-code] [codex]`, defaulting to all three surfaces and to `$SUDO_USER` as owner.
- `infra/vps/enable-delta-runner.sh` accepts no arguments or `--remove`; `infra/vps/enable-duet.sh` accepts `[--operator | --remove] [--user NAME]`; `infra/vps/enable-muse-agent.sh` accepts `[--remove]`.
- `infra/vps/enable-guest.sh` accepts `[--dry-run] <​tenant> <​agent-count>` or `[--dry-run] --remove <​tenant>`, with 16 guest seats (`guest-01` to `guest-16`).

## Contracts

- All scripts except `infra/vps/delta-app-lease.sh` run with `set -euo pipefail`. Invalid tags, unit names, release symlink targets (`releases/<​40-or-64-hex>`), counts, tenant names and numeric environment values are refused with `die` before mutation.
- In `infra/vps/deploy-release.sh`, a tag must verify as a git tag, peel to a commit, and be an ancestor of `SUBSTRATE_MAIN_REF` (default `main`). A `mkdir` lock under the release root serialises deploys, builds refuse below `SUBSTRATE_DEPLOY_MIN_FREE_GB` free space (default 5, 0 disables), releases are reused only when `.release-ready` matches and `node_modules`, `package.json` and `bun.lock` exist, and `current` is swapped via a temporary symlink plus `mv -Tf`.
- Deploy health checking distinguishes success, retryable no-answer and definitive HTTP failure, polls until `SUBSTRATE_HEALTH_DEADLINE`, optionally requires store fields from the health body only when the corresponding names are set in the env file, and on restart, health or store failure restores the old `current` and exits 1. Pruning keeps current, previous and any release containing a running process's working directory, and skips pruning entirely when some process working directory cannot be read.
- Preflight and gate modes must be exactly `off`, `report` or `enforce`; `report` continues after failure, `enforce` dies before the swap, and a missing script or missing `bun` returns 2 from `run_release_script`. The `--dry-run` path creates and deletes nothing and reports hardlink-aware unique bytes from a single `du`.
- The `enable-*` scripts rewrite the env file only through a temp-file rename preserving mode and owner, refuse values containing newline, carriage return, `$`, backslash or quote in `env_set`, and refuse list entries containing whitespace. Each installs an `EXIT` trap that restores a mode-0600 backup and restarts `substrate-mcp.service` on failure, except `infra/vps/enable-guest.sh` removal and the post-revocation tails of `infra/vps/enable-duet.sh` and `infra/vps/enable-delta-runner.sh`, which clear the trap once the server accepts revocation. `infra/vps/enable-guest.sh` records used seats before minting tokens and never rolls back a removal; a failed restart during removal escalates to stopping the unit.
- `infra/vps/enable-agents.sh` deduplicates surfaces, skips a surface whose existing token cannot be parsed literally or matches an operator token, and deletes earlier token files for skipped surfaces. `infra/vps/enable-delta-runner.sh` and `infra/vps/enable-duet.sh` mint a fresh token every enable run; `infra/vps/enable-muse-agent.sh` does so with `openssl rand -hex 32` and writes it only into the env file.

## Connections

- `infra/vps/deploy-release.sh` depends on `git`, `bun`, `systemctl`, `curl`, `df`, `du`, `tar`, `readlink` over `/proc` (or `SUBSTRATE_PROC_ROOT`), and the new release's `scripts/deploy-preflight.ts` and `scripts/release-gate.ts`; it reads `/etc/substrate/substrate.env` only via `grep -q` name checks for the store gate.
- The `enable-*` scripts depend on `systemctl`, `curl` against `SUBSTRATE_HEALTH_URL` (default `[link removed]`), `python3 -I` for JSON scope edits, `runuser`, and in `infra/vps/enable-delta-runner.sh` additionally `loginctl`, `useradd`, `ip` and the Delta binary under `/opt/delta-runner`, and in `infra/vps/enable-guest.sh` `openssl`.
- Release detection in several `enable-*` scripts greps `packages/mcp-server/src/types.ts` under `$RELEASE_ROOT/current` for the surface name, and `infra/vps/deploy-release.sh` parses unit files under its own directory for `ExecStart` entries that must exist in the release tree.

## Review notes

- Check any change to argument parsing, `usage` exits and environment validation against the pre-mutation `die` ordering, since several scripts rely on refusing before backups, locks or token files are created.
- Check swap, rollback and pruning changes together: `restore_current`, `swap_link`, `prune_releases` and `releases_in_use` jointly determine which trees survive a failed or no-restart deploy.
- Check changes to `env_get`, `env_set`, `list_edit` and `install_env_file` in each `enable-*` script separately, as the implementations differ (for example shadow detection in `infra/vps/enable-agents.sh` and multi-member edits in `infra/vps/enable-guest.sh`).
- Check trap placement relative to token writes and restarts, especially where traps are cleared after server-side revocation and where token files written earlier in a run must be removed on rollback.

<!-- openwiki:generated -->

## Files

- `infra/vps/delta-app-lease.sh`
- `infra/vps/deploy-release.sh`
- `infra/vps/enable-agents.sh`
- `infra/vps/enable-delta-runner.sh`
- `infra/vps/enable-duet.sh`
- `infra/vps/enable-guest.sh`
- `infra/vps/enable-muse-agent.sh`
