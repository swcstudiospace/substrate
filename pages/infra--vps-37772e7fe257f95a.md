<!-- openwiki:v1 {"module":"infra/vps","sourcesHash":"4b62cb0c3ba51e6ee71b204d47ae37ed863ecf5674534962cb37e0a6c68c2001","sourceSha":"146e4048acd6432991345a2874f885ca6a690602","sources":["infra/vps/delta-app-lease.sh","infra/vps/deploy-release.sh","infra/vps/enable-agents.sh","infra/vps/enable-delta-runner.sh","infra/vps/enable-duet.sh","infra/vps/enable-guest.sh","infra/vps/enable-muse-agent.sh"]} -->
# infra/vps

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains the VPS host scripts that deploy substrate releases and enable per-surface agent access by editing the server environment and restarting its systemd units.

## Interface

- `infra/vps/delta-app-lease.sh` has no arguments; it `exec`s `/root/.local/delta-svc.app/bin/delta-app` with `--database-dir /root/.local/share/delta --no-window --stdin-lease`, fed from `tail -f /dev/null`.
- `infra/vps/deploy-release.sh` takes one argument: a git tag, `rollback`, `--dry-run`, or `-h|--help|help` (exit 2). Behaviour is driven by `SUBSTRATE_*` variables for repo, release root, units, health URL/timeouts, preflight/gate/freeze modes, and test roots.
- `infra/vps/enable-agents.sh` takes `[--user NAME] [omp|claude-code|codex...]`, defaulting to all three surfaces and `$SUDO_USER` as owner.
- `infra/vps/enable-delta-runner.sh` takes no argument or `--remove`.
- `infra/vps/enable-duet.sh` takes `[--operator|--remove] [--user NAME]`; `infra/vps/enable-muse-agent.sh` takes `[--remove]`; `infra/vps/enable-guest.sh` takes `[--dry-run] <​tenant> <​1-16>` or `[--dry-run] --remove <​tenant>`.
- `infra/vps/enable-duet.sh` and `infra/vps/enable-muse-agent.sh` may invoke `infra/vps/deploy-release.sh` internally with `SUBSTRATE_DEPLOY_PREFLIGHT=enforce`. Tests call all scripts with stubbed `PATH` and redirected `SUBSTRATE_*_FILE`/`SUBSTRATE_*_ROOT` paths.

## Contracts

- All scripts except `infra/vps/delta-app-lease.sh` run `set -euo pipefail`; validation failures call `die` (exit 1) and usage errors exit 2.
- `infra/vps/deploy-release.sh` requires the tag to exist, peel to a 40/64-hex commit, and be an ancestor of `SUBSTRATE_MAIN_REF` (default `main`); it acquires `$ROOT/.deploy.lock` via `mkdir`, enforces a free-disk floor (`SUBSTRATE_DEPLOY_MIN_FREE_GB`, default 5, 0 disables), and swaps `current`/`previous` only via a temporary symlink plus `mv -Tf` after `validate_rel` accepts `releases/<​sha>`.
- In `infra/vps/deploy-release.sh`, `report` preflight/gate modes always continue and `enforce` dies before the swap; health treats HTTP 2xx as pass, `000`/empty as retryable until `SUBSTRATE_HEALTH_DEADLINE`, and 401/other codes as definitive failure, then rolls `current` back and restarts. Pruning keeps current, previous, and any release containing a running process's cwd, and prunes nothing when cwd scanning returns 3 (permission denied). `--dry-run` creates, locks, and deletes nothing.
- The `enable-*` scripts write the env file only via a `mktemp` file moved into place preserving mode/owner; `env_set` rejects values containing newline, CR, `$`, `\`, or `'`. Failures after a backup trigger an `EXIT` trap that restores the backup and re-runs the health check. `infra/vps/enable-guest.sh` `--remove` is explicitly not rolled back, and seats in `SUBSTRATE_GUEST_USED_SEATS`/`SUBSTRATE_GUEST_RETIRED_SEATS` are never reallocated.
- `infra/vps/enable-agents.sh` skips surfaces whose token is operator-listed or uses unresolved escapes/expansion, and deletes a skipped surface's earlier token file.

## Connections

- `infra/vps/deploy-release.sh` depends on `git`, `bun`, `systemctl`, `curl`, `df`, `du`, `/proc` cwd links, the new release's `scripts/deploy-preflight.ts` and `scripts/release-gate.ts`, and optionally `packages/cli/src/operations-host.ts`.
- The `enable-*` scripts depend on `systemctl`, `curl`, `python3 -I`, `openssl` or `/dev/urandom`, `runuser`, and grep checks of `packages/mcp-server/src/types.ts` under `$RELEASE_ROOT/current` for the surface name. `infra/vps/enable-delta-runner.sh` additionally uses `loginctl`, `useradd`, `ip`, and the runner user's `delta` binary.

## Review notes

- Check the duplicated `env_get`/`env_set`/`list_edit` implementations across the `enable-*` scripts for drift, especially `infra/vps/enable-agents.sh`, which resolves multiple `EnvironmentFile=` sources while the others read one file.
- In `infra/vps/deploy-release.sh`, verify lock cleanup, symlink validation, the `releases_in_use` exit-3 path, and that new prune/health/store checks fail before, not after, the `current` swap.
- Verify any token change keeps token values out of stdout/stderr and preserves the backup, rollback-trap, and post-restart `is-active` ordering.

<!-- openwiki:generated -->

## Files

- `infra/vps/delta-app-lease.sh`
- `infra/vps/deploy-release.sh`
- `infra/vps/enable-agents.sh`
- `infra/vps/enable-delta-runner.sh`
- `infra/vps/enable-duet.sh`
- `infra/vps/enable-guest.sh`
- `infra/vps/enable-muse-agent.sh`
