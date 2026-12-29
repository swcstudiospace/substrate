<!-- openwiki:v1 {"module":"infra/vps","sourcesHash":"e7c1506e0a2cb7730c763cd2057d7cd9f5b9dcef99105948a95b3722983a5f50","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["infra/vps/deploy-release.sh","infra/vps/enable-agents.sh","infra/vps/enable-duet.sh","infra/vps/enable-guest.sh","infra/vps/remove-lightrag.sh"]} -->
# infra/vps

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains Bash scripts for deploying substrate releases on a VPS and provisioning or removing host-level access for agents, Duet, guest tenants, and retired services.

## Interface

- `infra/vps/deploy-release.sh` accepts `<​tag>`, `rollback`, `--dry-run`, or `-h|--help|help`. A tag deploy validates and builds the tagged commit, swaps `/opt/agent-substrate/current` by default, restarts configured units, health-checks them, and prints `current -> releases/<​sha>`. `rollback` swaps to `previous`. `--dry-run` reports which releases a redeploy or new-tag deploy would prune and runs the current release's preflight in report mode.
- `infra/vps/deploy-release.sh` is configured through `SUBSTRATE_*` environment variables, including release root, repo, main ref, health URL and timing, unit list, free-disk floor, and the `SUBSTRATE_DEPLOY_PREFLIGHT`, `SUBSTRATE_DEPLOY_GATE`, and `SUBSTRATE_DEPLOY_FREEZE` modes (`off|report|enforce`).
- `infra/vps/enable-agents.sh` accepts `[--user NAME] [omp] [claude-code] [codex]`; with no surface it uses all three. It writes per-surface tokens under the agent account's `~/.config/substrate/`.
- `infra/vps/enable-duet.sh` accepts `[--operator | --remove] [--user NAME]` and writes `~/.config/substrate/duet.token` for the connector account. It invokes `infra/vps/deploy-release.sh` itself when the current release lacks the `duet` surface.
- `infra/vps/enable-guest.sh` accepts `[--dry-run] <​tenant> <​agent-count>` or `[--dry-run] --remove <​tenant>`, selecting from seats `guest-01` through `guest-16`.
- `infra/vps/remove-lightrag.sh` accepts no argument or `--dry-run`.

## Contracts

- `infra/vps/deploy-release.sh` refuses malformed tags, tags that are not Git tags, commits not ancestral to the main ref, non-absolute or unsafe release roots, invalid numeric settings, symlink release paths, and unexpected release directory names. It takes `$ROOT/.deploy.lock` by `mkdir`, refuses to build below `SUBSTRATE_DEPLOY_MIN_FREE_GB` (default 5, 0 disables), builds via `git archive` plus `bun install --frozen-lockfile`, requires `package.json`, `bun.lock`, and each unit's `ExecStart` entry file, and swaps links with a temporary symlink plus `mv -Tf`. Failed restart, health, or store checks restore the old `current` and restart; pruning runs only when restarts are enabled and keeps current, previous, and any release that is a running process's working directory. If any process working directory is unreadable, pruning is skipped. `report` hook modes continue after failure; `enforce` dies before the swap.
- The `enable-*` scripts refuse a root or nonexistent agent account, require a readable/writable env file, and reject values containing newline, carriage return, `$`, `\`, or quotes in `env_set`. Env writes go through a temporary file renamed over the target, preserving mode and owner. `infra/vps/enable-agents.sh` reuses an existing non-operator token, mints 32 random bytes when absent, skips surfaces whose token is operator-listed or uses unresolved expansion, and restores the backup env file and removes newly minted token files on failure. `infra/vps/enable-duet.sh` mints a fresh token each non-remove run, drops prior Duet tokens from operator and steering lists, and on `--remove` clears the token and grants without restoring the backup after server-side revocation succeeds. `infra/vps/enable-guest.sh` never reissues used or retired seats; `--remove` records the tenant in `SUBSTRATE_GUEST_REVOKED` and seats in `SUBSTRATE_GUEST_RETIRED_SEATS` before clearing tokens, has no rollback, and stops the unit if restart fails. `infra/vps/remove-lightrag.sh` only removes `*lightrag*`/`*ragflow*` entries named `*.service`, `*.timer`, `*.socket`, or their `.d` directories, leaves other matching names in place, and only stops matching Docker containers while clearing their restart policy.

## Connections

- All scripts depend on Bash with `set -euo pipefail`, `systemctl`, and `curl` against a health URL defaulting to `[link removed]`. `infra/vps/deploy-release.sh` additionally uses `git`, `bun`, `df`, `tar`, `du`, `readlink` over `/proc` (or `SUBSTRATE_PROC_ROOT`), the new release's `scripts/deploy-preflight.ts` and `scripts/release-gate.ts`, and `packages/cli/src/operations-host.ts` when `SUBSTRATE_DATAPLANE` is truthy. The `enable-*` scripts read and rewrite `/etc/substrate/substrate.env` by default, parse the `substrate-mcp.service` unit and its drop-ins, use `runuser` to act as the target account, and call `python3 -I` to update `SUBSTRATE_REPO_SCOPES` JSON. `infra/vps/enable-guest.sh` uses `openssl` for tokens; `infra/vps/remove-lightrag.sh` optionally uses `docker`.

## Review notes

- Check any change to tag, SHA, unit-name, path, or token-format regexes, symlink checks in release and token-file handling, and the `mv -Tf` swap ordering.
- Verify rollback traps restore the exact prior `current`, env file, and token files, and that `enable-guest.sh --remove` intentionally never restores revoked tokens.
- Confirm env-file parsing still honours last-assignment-wins, drop-in ordering, post-env-file shadowing, and quote/expansion rejection, since server-visible values depend on it.
- Test `--dry-run` paths for side effects, prune decisions against hardlinked trees and unreadable `/proc` entries, and health/store parsing against missing or nested JSON fields.

<!-- openwiki:generated -->

## Files

- `infra/vps/deploy-release.sh`
- `infra/vps/enable-agents.sh`
- `infra/vps/enable-duet.sh`
- `infra/vps/enable-guest.sh`
- `infra/vps/remove-lightrag.sh`
