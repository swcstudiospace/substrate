<!-- openwiki:v1 {"module":".github","sourcesHash":"52661ea722eec5d223b2ca21cccf28b3ed55fd98b6cedb41cb0519c61cb2b06f","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines the repository's GitHub Actions workflows and two local composite actions for verification, builds, automated review, and wiki publication.

## Interface

- `.github/actions/install-uv/action.yml`: composite action with no inputs. Downloads uv 0.13.4 to `$RUNNER_TEMP`, verifies SHA-256 `2b428396f12572d4429cf210ca234dd599a33b3af0958a4d5ed569d63e3f344f`, extracts it, appends `$RUNNER_TEMP` to `$GITHUB_PATH`, and runs `uv --version`. Called by the `verify` job in `.github/workflows/ci.yml`.
- `.github/actions/scratch-postgres/action.yml`: composite action with inputs `mode` (`start` by default) and `database` (`substrate_test` by default). `start` writes `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV`; `stop` stops the cluster under `$RUNNER_TEMP/scratch-pg` if `data/postmaster.pid` exists. Called by `.github/workflows/ci.yml` for start and, with `mode: stop` and `if: always()`, for stop.
- `.github/workflows/ci.yml`: triggered by pull requests, pushes to `main`, a Monday 03:17 UTC schedule, and `workflow_dispatch`. Jobs are `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/bazel.yml`: triggered by pull requests, pushes to `main`, and `workflow_dispatch`; single job `bazel`.
- `.github/workflows/binaries.yml`: `workflow_dispatch` only; single job `build`.
- `.github/workflows/hindsight-lag.yml`: Monday 04:43 UTC schedule and `workflow_dispatch`; jobs `lag` and `report-failure`, where `report-failure` needs `lag`.
- `.github/workflows/muse-review.yml`: pull requests (`opened`, `synchronize`, `reopened`) and `workflow_dispatch` with required `pr_number` and optional `head_ref`, `head_sha`, and `head_author`; single job `muse-review`, exposing step `pr` outputs `number`, `ref`, `sha`, and `author`.
- `.github/workflows/openwiki.yml`: pushes to `main` and `workflow_dispatch` with `max_pages` (default `"30"`). Job `build` outputs `publishable`; job `publish` needs `build`.

## Contracts

- Most bash steps run `set -euo pipefail`; failures abort the step unless the step or job sets `continue-on-error` or captures the status explicitly.
- `.github/actions/install-uv/action.yml` aborts on checksum mismatch via `sha256sum -c -`.
- `.github/actions/scratch-postgres/action.yml` aborts with exit 1 if no `initdb` is found under `/usr/lib/postgresql/*/bin` after an install attempt, if `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is not on `PATH`, or if `mode` is neither `start` nor `stop`. On `start` it removes `$RUNNER_TEMP/scratch-pg` first, selects a port by binding `127.0.0.1:0` from Python, and starts PostgreSQL with `listen_addresses=127.0.0.1`, trust auth, and `fsync=off`.
- `.github/workflows/bazel.yml` exits 1 before Bazel runs if `git ls-files` contains `user.bazelrc` case-insensitively or any entry with mode `120000`, and exits 1 if `bazel mod deps --lockfile_mode=update` leaves `MODULE.bazel.lock` modified. The lockfile upload step uses `if: always()` and `continue-on-error: true`.
- `.github/workflows/ci.yml` gates every job on `vars.CI_ENABLED == 'true'`; `verify` and `boot-gate` also exclude same-repository-external pull requests by requiring `github.event.pull_request.head.repo.full_name == github.repository` for pull requests, and exclude the schedule. `dependency-audit` excludes pull requests. `boot-gate` additionally requires `vars.BOOT_GATE == 'true'` and sets `continue-on-error: true`.
- `.github/workflows/bazel.yml` and `.github/workflows/muse-review.yml` apply the same same-repository pull-request condition; `.github/workflows/binaries.yml` requires `vars.CI_ENABLED == 'true'`.
- `.github/workflows/muse-review.yml` keeps top-level permissions at `contents: read`, `checks: read`, and `pull-requests: read`, while the `muse-review` job sets `contents: write`, `checks: write`, and `pull-requests: write`. It exits 1 if pull-request coordinates remain empty, if the manifest has no Linux x86 artifact with a URL and SHA-256, or if that SHA-256 differs from `MUSE_SHA256`. The credential step exits 1 when `MUSE_AUTH_JSON` is present but `muse usage` fails; when absent it only prints a message.
- `.github/workflows/openwiki.yml` restricts `build` to `github.ref == 'refs/heads/main'`, sets `publishable=true` only when the generator exit status is 0 or 1, and runs `publish` only when `publishable == 'true'`. `build` exits 1 when `MUSE_AUTH_JSON` is empty or `muse usage` fails, and removes `$HOME/.config/muse/auth.json` with `if: always()`.

## Connections

- Workflows check out with `actions/checkout` (various pinned SHAs or `v4`), install Bun 1.4.0 via `oven-sh/setup-bun`, and run `bun install --frozen-lockfile`, `bunx tsc --noEmit`, `bunx biome lint`, `bun test`, `bun run check:phase-close`, `bun scripts/audit-gate.ts`, `bun run gate:boot`, and `bun run build:binaries` as applicable.
- `.github/workflows/ci.yml` runs Python tests through the local uv action: `uv run --no-project --with httpx==0.28.1 --with pytest==9.1.1 python -m pytest packages/miner/tests packages/dispatcher/tests infra/vps/embed-standby`.
- `.github/workflows/hindsight-lag.yml` runs `bun scripts/hindsight-lag.ts` with `GITHUB_TOKEN`, `--repo`, and `--token-env`; the failure path adds `--report-failure` and `--run-url`.
- `.github/workflows/muse-review.yml` downloads a Muse manifest from `lookaside.facebook.com`, checks out `swcstudiospace/ultrathink` at `REVIEWER_REF` `4a62074d14a5822a172cb0db327a977a82c6218f` into `.muse-reviewer`, installs Qwen CLI `0.28.6` via npm and Omp `v19.4.11` via `[link removed]`, and runs `.muse-reviewer/src/ship/muse-ci.ts` with Bun using an empty temporary `bunfig.toml`, `--env-file=/dev/null`, `--no-install`, and the reviewer's tsconfig.
- `.github/workflows/openwiki.yml` fetches commit `cadc01fe66a4639ad4e84a52a565c769e1e61757` from `[link removed]`, runs `src/wiki/cli.ts` from that checkout, and passes the result between jobs with `actions/upload-artifact` and `actions/download-artifact`; `publish` holds `contents: write` and performs no checkout.
- Runner selection uses `vars.CI_RUNNER`, `vars.CI_REVIEW_RUNNER`, or a literal `ubuntu-latest`/`ubuntu-24.04` fallback depending on the workflow; `.github/workflows/binaries.yml` uses `runs-on: ubuntu-latest` directly.

## Review notes

- Check every pinned external reference when it changes: action SHAs, Bun 1.4.0, uv 0.13.4 and its SHA-256, Muse `MUSE_VERSION`/`MUSE_SHA256` in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, `REVIEWER_REF`, and the OpenWiki generator SHA.
- Check job-level `if:` conditions and `permissions:` together, especially the write grants in `.github/workflows/muse-review.yml` (`muse-review` job) and `.github/workflows/openwiki.yml` (`publish` job), and the `issues: write` grants in `.github/workflows/hindsight-lag.yml`.
- Check changes to `$GITHUB_PATH`, `$GITHUB_ENV`, and `$GITHUB_OUTPUT` writes, credential file creation and permissions (`chmod 600`, `umask 077`) in `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, and the `.git/info/exclude` entries in `.github/workflows/muse-review.yml`.
- Check ordering in `.github/workflows/ci.yml`: scratch Postgres starts before tests and the `mode: stop` step uses `if: always()`; in `.github/workflows/openwiki.yml`, `publish` replaces `index.md` and `pages` wholesale and exits 0 without pushing when `git diff --cached --quiet` succeeds.

<!-- openwiki:generated -->

## Files

- `.github/actions/install-uv/action.yml`
- `.github/actions/scratch-postgres/action.yml`
- `.github/workflows/bazel.yml`
- `.github/workflows/binaries.yml`
- `.github/workflows/ci.yml`
- `.github/workflows/hindsight-lag.yml`
- `.github/workflows/muse-review.yml`
- `.github/workflows/openwiki.yml`
