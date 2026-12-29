<!-- openwiki:v1 {"module":"infra/vps","sourcesHash":"b61825f13efaf5af368d2dd3b1194e8647faa4e5337a3243be4ff5270651630b","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["infra/vps/delta-app-lease.sh","infra/vps/deploy-release.sh","infra/vps/enable-agents.sh","infra/vps/enable-delta-runner.sh","infra/vps/enable-duet.sh","infra/vps/enable-guest.sh","infra/vps/enable-muse-agent.sh"]} -->
# infra/vps

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains root-run shell scripts that deploy substrate releases and provision or revoke per-surface tokens on a VPS host.

## Interface

- `infra/vps/delta-app-lease.sh` has no arguments and `exec`s `/root/.local/delta-svc.app/bin/delta-app` with `--database-dir`, `--no-window`, `--stdin-lease`, and stdin from `tail -f /dev/null`.
- `infra/vps/deploy-release.sh` is invoked as `<​tag>`, `rollback`, or `--dry-run`; configuration is via `SUBSTRATE_*` environment variables including release root, repo, main ref, health URL/timeouts, unit list, preflight/gate/freeze modes, and disk floor.
- `infra/vps/enable-agents.sh` accepts `[--user NAME] [omp] [claude-code] [codex]`; with no surface it uses all three.
- `infra/vps/enable-delta-runner.sh` accepts no arguments or `--remove`.
- `infra/vps/enable-duet.sh` accepts `[--operator | --remove] [--user NAME]`; default mode is `notes`.
- `infra/vps/enable-guest.sh` accepts `[--dry-run] <​tenant> <​agent-count>` or `[--dry-run] --remove <​tenant>`.
- `infra/vps/enable-muse-agent.sh` accepts no arguments or `--remove`.

## Contracts

- `infra/vps/deploy-release.sh`, `infra/vps/enable-agents.sh`, `infra/vps/enable-delta-runner.sh`, `infra/vps/enable-duet.sh`, `infra/vps/enable-guest.sh`, and `infra/vps/enable-muse-agent.sh` run with `set -euo pipefail` and exit non-zero via `die` on invalid input.
- `infra/vps/deploy-release.sh` validates tag, symlink-target, unit-name, and numeric environment formats; requires the tag to resolve to a commit ancestor of the main ref; acquires `$ROOT/.deploy.lock` via `mkdir`; swaps `current` with `ln -s` plus `mv -Tf`; on restart, health, or store failure it restores the old `current` and exits 1. `rollback` requires a readable `previous` and similarly restores on failure. Pruning refuses unexpected release names and symlinks and skips releases in use; if any process working directory is unreadable it prunes nothing.
- The `enable-*` scripts read the env file by last assignment, reject values containing newline, carriage return, `$`, `\`, or `'`, and replace the env file by writing a temporary file, copying mode/owner, and renaming. Most trap failures to restore a backup copy and restart `substrate-mcp.service`; `infra/vps/enable-guest.sh --remove` does not restore and instead stops the unit if restart fails.
- `infra/vps/enable-agents.sh` refuses a root owner, refuses when the unit does not list the env file, skips surfaces whose existing token is unresolved or listed in `SUBSTRATE_OPERATOR_TOKENS`, and deletes token files for skipped surfaces.
- `infra/vps/enable-guest.sh` enforces tenant format, count 1–16, and never re-selects surfaces present in taken, used, retired, or token-bearing sets.

## Connections

- All scripts depend on bash, coreutils, `systemctl`, `curl`, and files under `/etc/substrate/` and `/etc/systemd/system/`; health checks default to `[link removed]`.
- `infra/vps/deploy-release.sh` depends on `git`, `bun`, `df`, `tar`, `du`, `readlink`, `/proc`, and release-tree scripts `scripts/deploy-preflight.ts` and `scripts/release-gate.ts` run via `bun`.
- The `enable-*` scripts depend on `runuser`, `id`, `getent`, `python3 -I` for JSON scope edits, and token generation from `/dev/urandom` or `openssl rand -hex 32`.
- `infra/vps/enable-delta-runner.sh` additionally depends on `loginctl`, `useradd`, `ip`, `pkill`, and binaries under `/opt/delta-runner`.

## Review notes

- Check that any new environment variable is validated before use and that validation failures occur before file or symlink mutation.
- Check that env-file writes still go through temporary-file plus rename, preserve mode/owner, and that rollback traps restore the correct backup and restart behaviour for the mode.
- Check token handling for new print statements, argument passing, or client-file writes that change mode, ownership, symlink handling, or which surfaces receive copies.
- Check `infra/vps/deploy-release.sh` for changes to lock acquisition, atomic swap, health/store gating, settle checks, and prune keep-sets, including the `--dry-run` path remaining free of creates, deletes, and locks.

<!-- openwiki:generated -->

## Files

- `infra/vps/delta-app-lease.sh`
- `infra/vps/deploy-release.sh`
- `infra/vps/enable-agents.sh`
- `infra/vps/enable-delta-runner.sh`
- `infra/vps/enable-duet.sh`
- `infra/vps/enable-guest.sh`
- `infra/vps/enable-muse-agent.sh`
