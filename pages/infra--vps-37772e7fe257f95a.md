<!-- openwiki:v1 {"module":"infra/vps","sourcesHash":"ff3a575a8d3e41adf0af55976e123b1b170eea6258cc2669638a764b697fb960","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["infra/vps/deploy-release.sh","infra/vps/enable-agents.sh","infra/vps/enable-duet.sh","infra/vps/enable-guest.sh","infra/vps/remove-lightrag.sh"]} -->
# infra/vps

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains the VPS host-operation scripts for deploying substrate-mcp releases, provisioning per-surface tokens on the host, and removing retired RAG units.

## Interface

- `infra/vps/deploy-release.sh` is invoked as `deploy-release.sh <​tag>`, `deploy-release.sh rollback`, `deploy-release.sh --dry-run`, or with `-h`/`--help`/`help`. It is configured through `SUBSTRATE_*` environment variables, including release root, repository, main ref, health URL/timeouts, unit list, and hook modes.
- `infra/vps/enable-agents.sh` is invoked as `enable-agents.sh [--user NAME] [omp] [claude-code] [codex]`; with no surface named it processes `omp`, `claude-code`, and `codex`.
- `infra/vps/enable-duet.sh` is invoked as `enable-duet.sh [--operator | --remove] [--user NAME]`. In its `deploy_clone` path it invokes `infra/vps/deploy-release.sh` from the same directory.
- `infra/vps/enable-guest.sh` is invoked as `enable-guest.sh [--dry-run] <​tenant> <​agent-count>` or `enable-guest.sh [--dry-run] --remove <​tenant>`.
- `infra/vps/remove-lightrag.sh` is invoked with no argument or `--dry-run`; any other argument prints usage and exits 2.

## Contracts

- `infra/vps/deploy-release.sh` validates tag names, resolves tags to commits that are ancestors of the main ref, creates releases under `releases/<​sha>`, and swaps `current` by creating a temporary symlink and renaming it with `mv -Tf`. It validates release-root, health, timing, and hook-mode values before use, acquires `$ROOT/.deploy.lock` with `mkdir`, and refrains from building when `df` reports less than the configured free-space floor (unless that floor is `0`).
- In `infra/vps/deploy-release.sh`, preflight and gate modes other than `off`, `report`, and `enforce` cause exit before the build. `enforce` exits before changing `current` when the invoked script returns non-zero or unavailable; `report` logs and continues. After a swap, failure of restart, health polling, or store checks calls `restore_current` and exits 1. Pruning keeps current, previous, and releases found in a running process working directory; when `releases_in_use` returns 3, pruning is skipped.
- `infra/vps/enable-agents.sh`, `infra/vps/enable-duet.sh`, and `infra/vps/enable-guest.sh` reject values containing newline, carriage return, `$`, backslash, or quotes in their `env_set` write path. `infra/vps/enable-agents.sh` skips surfaces whose existing token is unresolved by its parser or appears in the parsed operator-token list, and removes earlier token files for skipped surfaces. `infra/vps/enable-guest.sh` refuses tenant names outside its pattern, counts outside 1–16, and surfaces outside `guest-01`–`guest-16` in tenant data.
- `infra/vps/enable-agents.sh` and `infra/vps/enable-duet.sh` install a backup of the env file and, on non-zero exit while a backup exists, attempt to restore it and re-check health. `infra/vps/enable-guest.sh` does this for adds, but its `--remove` path has no env-file rollback; on restart failure it reports distinct outcomes for unhealthy service, stopped service, and a service that neither restarts nor stops.
- `infra/vps/remove-lightrag.sh` only acts on unit-directory entries whose names contain `lightrag` or `ragflow`; `.service`, `.timer`, and `.socket` files are disabled and removed, matching drop-in directories are removed, and other matching names are reported and left in place.

## Connections

- `infra/vps/deploy-release.sh` depends on `git`, `tar`, `bun`, `systemctl`, `curl`, `df`, `readlink`, `du`, and `ls`, and invokes `scripts/deploy-preflight.ts` and `scripts/release-gate.ts` from the new release tree; the internals of those scripts are not in the source given here. It reads the env file at `SUBSTRATE_HEALTH_ENV_FILE` only through `grep -q` name checks in `env_sets`.
- `infra/vps/enable-agents.sh`, `infra/vps/enable-duet.sh`, and `infra/vps/enable-guest.sh` depend on a systemd unit file (default `/etc/systemd/system/substrate-mcp.service`), an env file (default `/etc/substrate/substrate.env`), `systemctl`, `curl`, and `python3` for `SUBSTRATE_REPO_SCOPES` JSON handling. `infra/vps/enable-duet.sh` and `infra/vps/enable-guest.sh` also grep `packages/mcp-server/src/types.ts` under the current release. `infra/vps/enable-guest.sh` additionally uses `openssl rand -hex 32` for new tokens. `infra/vps/remove-lightrag.sh` depends on `systemctl` and, when present, `docker`.

## Review notes

- Check any change to name-validation regexes, symlink tests (`-L`, `readlink`, `validate_rel`), and the lock cleanup trap in `infra/vps/deploy-release.sh`, since `cleanup` is guarded by `BASH_SUBSHELL` and only removes the lock after `acquire_lock` wins it.
- Check the ordering in `cmd_deploy` and `cmd_rollback`: hook execution, `previous` update, and pruning happen at specific points relative to the `current` swap and health checks.
- Check env-file parsing changes against the last-assignment-wins and quote-stripping behaviour in each `env_get`, and against the shadowing check in `infra/vps/enable-agents.sh`.
- Check that token values continue to flow only into env files and owner token files, and that failure paths in each script still remove or retain token files as their rollback code specifies.

<!-- openwiki:generated -->

## Files

- `infra/vps/deploy-release.sh`
- `infra/vps/enable-agents.sh`
- `infra/vps/enable-duet.sh`
- `infra/vps/enable-guest.sh`
- `infra/vps/remove-lightrag.sh`
