<!-- openwiki:v1 {"module":"infra/vps","sourcesHash":"c2e43a3515d0f5684ef5bf2bd26a7411ce60e591d1e1126a487dcbcb3ea24dfb","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["infra/vps/deploy-release.sh","infra/vps/enable-agents.sh","infra/vps/enable-duet.sh","infra/vps/enable-guest.sh","infra/vps/remove-lightrag.sh"]} -->
# infra/vps

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides Bash scripts for deploying releases and provisioning agent, Duet, guest, and retired-service access on a single VPS host.

## Interface

`infra/vps/deploy-release.sh` takes one argument: a git tag, `rollback`, or `--dry-run`. It reads configuration from `SUBSTRATE_*` variables, including `SUBSTRATE_RELEASE_ROOT` (default `/opt/agent-substrate`), `SUBSTRATE_REPO`, `SUBSTRATE_MAIN_REF`, `SUBSTRATE_RELEASE_UNITS`, `SUBSTRATE_HEALTH_URL`, and hook modes `SUBSTRATE_DEPLOY_PREFLIGHT` and `SUBSTRATE_DEPLOY_GATE`.

`infra/vps/enable-agents.sh` takes `[--user NAME] [omp] [claude-code] [codex]`, defaulting to all three surfaces and `$SUDO_USER` for the account. `infra/vps/enable-duet.sh` takes `[--operator | --remove] [--user NAME]`. `infra/vps/enable-guest.sh` takes `[--dry-run] <​tenant> <​agent-count>` or `[--dry-run] --remove <​tenant>`. `infra/vps/remove-lightrag.sh` takes no argument or `--dry-run`.

`infra/vps/deploy-release.sh` also invokes `scripts/deploy-preflight.ts` and `scripts/release-gate.ts` from the new release tree.

## Contracts

`infra/vps/deploy-release.sh` validates tag names, resolves tags to 40- or 64-hex commits, and requires ancestry on the main ref. It holds `$ROOT/.deploy.lock` via `mkdir`, swaps `current` and `previous` with `ln -s` plus `mv -Tf`, and checks release names against `releases/[0-9a-f]{40}([0-9a-f]{24})?`. A health failure in deploy or rollback restores the prior `current` and exits 1. Pruning runs only when `SUBSTRATE_RELEASE_RESTART=1` and removes every release directory except current and previous; unexpected names or symlinks abort pruning. `--dry-run` acquires no lock and removes nothing.

`infra/vps/enable-agents.sh` rejects a root owner, requires `SUBSTRATE_PLANNING_STEERING_AUDIT_TABLE` to be on, skips surfaces whose token is unresolved or listed in `SUBSTRATE_OPERATOR_TOKENS`, and deletes earlier token files for skipped surfaces. `infra/vps/enable-duet.sh` revokes old Duet tokens from `SUBSTRATE_OPERATOR_TOKENS` and steering principal lists before applying the requested grant; `--remove` clears the server token and does not restore it after server acceptance. `infra/vps/enable-guest.sh` limits tenants to a lowercase pattern, allocates only unused seats `guest-01` through `guest-16`, records used and retired seats, and treats removal as non-rollback: on restart failure it attempts `systemctl stop`.

All three enable scripts reject env values containing newline, carriage return, `$`, `\`, or `'`, write env files through a temporary file renamed over the target, and create backups before changes. `infra/vps/remove-lightrag.sh` only acts on names containing `lightrag` or `ragflow` in the unit directory; other matching names are printed and left in place, and Docker containers are stopped with restart policy cleared rather than deleted.

## Connections

`infra/vps/deploy-release.sh` depends on `git`, `bun`, `systemctl`, `curl`, `df`, `tar`, and files under `/etc/substrate/` and the release root. `infra/vps/enable-agents.sh` and `infra/vps/enable-duet.sh` depend on `systemctl`, `curl`, `runuser`, `python3`, the env file (default `/etc/substrate/substrate.env`), and the unit file. `infra/vps/enable-guest.sh` additionally uses `openssl` and the current release's `packages/mcp-server/src/types.ts`. `infra/vps/remove-lightrag.sh` uses `systemctl` and, when present, `docker`.

## Review notes

Check that any new env variable written by an enable script is validated against systemd expansion characters and shadowing assignments after the target env file. Verify rollback paths delete token files written in the same run and that guest removal never restores revoked tokens. For `infra/vps/deploy-release.sh`, check lock ownership on failure exits, the atomic swap helper, health and store checks before pruning, and that `--dry-run` still performs no mutation. For `infra/vps/remove-lightrag.sh`, check the glob patterns do not widen beyond the two retired names.

<!-- openwiki:generated -->

## Files

- `infra/vps/deploy-release.sh`
- `infra/vps/enable-agents.sh`
- `infra/vps/enable-duet.sh`
- `infra/vps/enable-guest.sh`
- `infra/vps/remove-lightrag.sh`
