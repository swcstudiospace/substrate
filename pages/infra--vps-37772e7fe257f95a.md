<!-- openwiki:v1 {"module":"infra/vps","sourcesHash":"7339b22871d8e98d486f5c9f9d8be719592532eac34866277d53228094439e87","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["infra/vps/deploy-release.sh","infra/vps/enable-agents.sh","infra/vps/enable-duet.sh","infra/vps/enable-guest.sh","infra/vps/enable-muse-agent.sh","infra/vps/remove-lightrag.sh"]} -->
# infra/vps

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides host-side Bash scripts for deploying substrate releases on a VPS and for granting or revoking access for agent surfaces on `substrate-mcp.service`.

## Interface

- `infra/vps/deploy-release.sh` takes one argument: a git tag, `rollback`, or `--dry-run`; configuration is through `SUBSTRATE_*` environment variables including `SUBSTRATE_RELEASE_ROOT`, `SUBSTRATE_REPO`, `SUBSTRATE_MAIN_REF`, `SUBSTRATE_RELEASE_RESTART`, `SUBSTRATE_HEALTH_URL`, `SUBSTRATE_DEPLOY_PREFLIGHT`, and `SUBSTRATE_DEPLOY_GATE`.
- `infra/vps/enable-agents.sh` takes `[--user NAME] [omp] [claude-code] [codex]`; with no surface named it processes all three.
- `infra/vps/enable-duet.sh` takes `[--operator | --remove] [--user NAME]`.
- `infra/vps/enable-muse-agent.sh` takes no argument or `--remove`.
- `infra/vps/enable-guest.sh` takes `[--dry-run] <​tenant> <​agent-count>` or `[--dry-run] --remove <​tenant>`, with `agent-count` from 1 to 16.
- `infra/vps/remove-lightrag.sh` takes no argument or `--dry-run`.
- The enable scripts are configured mainly through `SUBSTRATE_ENV_FILE`, `SUBSTRATE_UNIT_FILE`, `SUBSTRATE_HEALTH_URL`, and, where relevant, `SUBSTRATE_RELEASE_ROOT` and `SUBSTRATE_GUEST_DIR`.

## Contracts

- `infra/vps/deploy-release.sh` validates tag names, requires the tag to peel to a commit that is an ancestor of the main ref, validates numeric and boolean environment values, takes `$ROOT/.deploy.lock` via `mkdir`, refuses to build when `df` reports less than `SUBSTRATE_DEPLOY_MIN_FREE_GB` free (unless that value is `0`), and swaps `current` by creating a temporary symlink and renaming it with `mv -Tf`.
- A deploy runs `scripts/deploy-preflight.ts` and `scripts/release-gate.ts` from the new release tree according to mode; `report` continues after failure, `enforce` exits before the swap, and an unrecognised mode value is refused. After the swap, failure of restart, health polling, or `stores_ok` restores the previous `current` target, restarts again, and exits 1.
- Pruning runs only when `SUBSTRATE_RELEASE_RESTART=1`, keeps the new current and previous releases, skips releases named by `releases_in_use` scanning `$SUBSTRATE_PROC_ROOT`, and refuses unexpected release names and symlinked release paths. `--dry-run` takes no lock and calls neither `build_release` nor `prune_releases`.
- The enable scripts rewrite the env file by building a scratch file next to it and renaming it over the original with mode and owner copied from the original; values containing newline, carriage return, `$`, backslash, or `'` are refused. `infra/vps/enable-agents.sh` additionally refuses a name that is assigned again in an `EnvironmentFile` applied after `SUBSTRATE_ENV_FILE`, skips a surface whose existing token is in `SUBSTRATE_OPERATOR_TOKENS`, and deletes earlier token files for skipped surfaces.
- `infra/vps/enable-guest.sh` refuses an existing tenant on add, refuses surfaces already present in used or retired seat lists, and on `--remove` does not restore the backup; if restart fails after revocation it attempts `systemctl stop` and exits 1.

## Connections

- `infra/vps/deploy-release.sh` calls `git`, `bun`, `systemctl`, `curl`, `df`, `du`, and `readlink`, reads unit files from its own directory, checks `[link removed]` by default, and optionally runs `packages/cli/src/operations-host.ts` from a release tree when `SUBSTRATE_DATAPLANE` matches `1`, `true`, `yes`, or `on`.
- The enable scripts call `systemctl`, `curl`, `python3 -I`, and `runuser`; `infra/vps/enable-guest.sh` and `infra/vps/enable-muse-agent.sh` mint tokens with `openssl rand -hex 32`, while `infra/vps/enable-agents.sh` and `infra/vps/enable-duet.sh` read `/dev/urandom`. `infra/vps/enable-duet.sh` and `infra/vps/enable-muse-agent.sh` may invoke `infra/vps/deploy-release.sh` on the clone's `HEAD` commit.
- `infra/vps/remove-lightrag.sh` calls `systemctl` and, when `docker` is on `PATH`, `docker ps`, `docker update`, and `docker stop`.

## Review notes

- Check changes to `validate_rel`, `read_rel`, `swap_link`, `releases_in_use`, and `prune_releases` together; the prune and dry-run paths duplicate the release-name and symlink checks and must stay consistent.
- Check changes to env-file parsing in each enable script separately; they do not share code, and `infra/vps/enable-agents.sh` orders files by the unit's `EnvironmentFile=` lines and drop-ins while the others read only `SUBSTRATE_ENV_FILE`.
- Check the `EXIT` traps and `changed`/`restarting` flags when editing token or env writes; rollback behaviour differs between add and remove paths, and between scripts.
- Check any change to health handling against both call sites in `infra/vps/deploy-release.sh`: return code `7` is retried until the deadline, while `22` and a custom `SUBSTRATE_HEALTH_CMD` result are final.

<!-- openwiki:generated -->

## Files

- `infra/vps/deploy-release.sh`
- `infra/vps/enable-agents.sh`
- `infra/vps/enable-duet.sh`
- `infra/vps/enable-guest.sh`
- `infra/vps/enable-muse-agent.sh`
- `infra/vps/remove-lightrag.sh`
