<!-- openwiki:v1 {"module":".github","sourcesHash":"bcc1dff8122eeaa0425555f49b83fbc3f84dc6080f9c8027ecfe4f15d95beb51","sourceSha":"025794552c73a0f5256272810591c88c00ff9406","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the GitHub Actions automation for CI, scheduled checks, dependency updates, binary builds, automated code review, and wiki generation.

## Interface

- `.github/actions/install-uv/action.yml`: Composite action with no inputs. Downloads uv 0.13.4 for `x86_64-unknown-linux-gnu` into `$RUNNER_TEMP`, verifies its SHA-256, extracts it, appends `$RUNNER_TEMP` to `$GITHUB_PATH`, and runs `uv --version`. Called by the `python-quality` and `verify` jobs in `.github/workflows/ci.yml`.
- `.github/actions/scratch-postgres/action.yml`: Composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). `start` locates or installs PostgreSQL binaries, selects a free loopback port via Python, runs `initdb` and `pg_ctl`, runs `createdb`, and appends `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV` plus the binary directory to `$GITHUB_PATH`. `stop` runs `pg_ctl stop` only if `$RUNNER_TEMP/scratch-pg/data/postmaster.pid` exists. Called by `verify` in `.github/workflows/ci.yml`, with `stop` under `if: always()`.
- `.github/workflows/bazel.yml`: Triggers on `pull_request`, `push` to `main`, and `workflow_dispatch`. Runs `bazel build //... --config=ci` and `bazel test //... --config=ci`.
- `.github/workflows/binaries.yml`: `workflow_dispatch` only. Runs `bun run build:binaries` and uploads `dist/bin` as artifact `substrate-binaries`.
- `.github/workflows/ci.yml`: Triggers on `pull_request`, `push` to `main`, weekly `schedule`, and `workflow_dispatch`. Jobs: `python-quality`, `secret-scan`, `verify`, `dependency-audit`, `boot-gate`, `live-stores`.
- `.github/workflows/hindsight-lag.yml`: Weekly `schedule` and `workflow_dispatch`. Runs `bun scripts/hindsight-lag.ts`; a second job `report-failure` runs on failure of the first.
- `.github/workflows/muse-review.yml`: Triggers on `pull_request` (`opened`, `synchronize`, `reopened`) and `workflow_dispatch` with inputs `pr_number`, `head_ref`, `head_sha`, `head_author`. Runs `.muse-reviewer/src/ship/muse-ci.ts` with the root-owned Bun at `/usr/local/lib/muse-review/bun`.
- `.github/workflows/openwiki.yml`: Triggers on `push` to `main` and `workflow_dispatch` with input `max_pages` (default `"30"`). `build` runs the generator CLI from `$RUNNER_TEMP/generator`; `publish` downloads artifact `openwiki` and pushes branch `openwiki`.
- `.github/dependabot.yml`: `version: 2` with weekly updates for `github-actions`, `bun` at `/`, and `pip` at `/packages/miner` and `/packages/dispatcher`, each with `open-pull-requests-limit: 3` and a `minor-and-patch` group.

## Contracts

- Most jobs in `.github/workflows/ci.yml`, `.github/workflows/binaries.yml`, and `.github/workflows/hindsight-lag.yml` are gated on `vars.CI_ENABLED == 'true'`; several also exclude `schedule` events. `.github/workflows/bazel.yml`, `.github/workflows/ci.yml`, and `.github/workflows/muse-review.yml` skip fork pull requests via `github.event.pull_request.head.repo.full_name == github.repository`.
- Top-level `permissions` are `contents: read` in `.github/workflows/bazel.yml`, `.github/workflows/binaries.yml`, `.github/workflows/ci.yml`, and `.github/workflows/openwiki.yml`, and `contents: read`, `checks: read`, `pull-requests: read` in `.github/workflows/muse-review.yml`. Job-level widening occurs in `.github/workflows/muse-review.yml` (`contents: write`, `checks: write`, `pull-requests: write`), `.github/workflows/hindsight-lag.yml` (`issues: write`), and the `publish` job in `.github/workflows/openwiki.yml` (`contents: write`). Checkouts use `persist-credentials: false` except where no checkout step is present.
- Pinned versions and hashes are checked in code: `sha256sum -c -` for uv and gitleaks 8.30.1 in `.github/workflows/ci.yml`; Bun `1.4.0` via `oven-sh/setup-bun` pins; Muse `1.4.18-R8587.1` with `MUSE_SHA256` compared against the downloaded manifest in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`; reviewer ref `REVIEWER_REF` as a 40-hex commit and generator commit `cadc01fe66a4639ad4e84a52a565c769e1e61757` fetched by OID.
- Failure behaviour: shell steps use `set -euo pipefail`. `.github/workflows/bazel.yml` exits 1 if `git ls-files` shows a tracked `user.bazelrc` or any tracked symlink (mode `120000`), or if `MODULE.bazel.lock` is dirty after `bazel mod deps --lockfile_mode=update`. `.github/actions/scratch-postgres/action.yml` exits 1 on missing PostgreSQL binaries, missing tools after install, or a `mode` other than `start`/`stop`. `.github/workflows/openwiki.yml` sets artifact upload to `if-no-files-found: error` and treats generator exit codes above 1 as not publishable via the `publishable` output.
- Concurrency: `cancel-in-progress: true` in `.github/workflows/bazel.yml` and `.github/workflows/ci.yml`; `false` in `.github/workflows/hindsight-lag.yml`, `.github/workflows/muse-review.yml`, and `.github/workflows/openwiki.yml`.

## Connections

- External downloads: `github.com/astral-sh/uv`, `github.com/gitleaks/gitleaks`, `github.com/oven-sh/bun`, `lookaside.facebook.com` Muse manifest, `npm` package `@​qwen-code/qwen-code@​0.28.6`, `omp.sh/install`, and `apt-get` packages `postgresql-16`/`17`, `postgresql`, and `postgresql-$major-pgvector`.
- `.github/workflows/ci.yml` `live-stores` starts Docker images by digest for Databend and NATS, exports `SUBSTRATE_TEST_DATABEND_URL`, `SUBSTRATE_TEST_NATS_URL`, and credentials as job `env`, and runs `bun test packages/mcp-server/src/gpc/live.test.ts`.
- Local entry points invoked: `bunx tsc --noEmit`, `bunx biome lint`, `bun test`, `bun run check:phase-close`, `bun scripts/audit-gate.ts`, `bun run gate:boot`, `bun scripts/hindsight-lag.ts`, `uvx ruff@​0.17.8`, `mypy@​1.18.2`, `pytest` suites under `packages/miner`, `packages/dispatcher`, and `infra/vps/embed-standby`, plus `infra/spacetime-control-plane` and `infra/spacetime-live-board` `verify` scripts.
- Runner selection uses `vars.CI_RUNNER`, `vars.CI_REVIEW_RUNNER`, or `vars.CI_REVIEW_RUNNER` with fallbacks `ubuntu-latest` or `ubuntu-24.04`; `.github/workflows/binaries.yml` uses `ubuntu-latest` directly.
- `.github/dependabot.yml` `bun` config ignores major updates for `typescript`, and major and minor updates for `@​rivet-dev/agentos`, `@​rivet-dev/agentos-sandbox`, `@​agentos-software/claude-code`, and `sandbox-agent`.

## Review notes

- Check paired updates: version strings together with their SHA-256 values for uv, gitleaks, Bun, and Muse, and `REVIEWER_REF` and the OpenWiki generator SHA together with any other file that pins the same value.
- Check any change to `permissions`, triggers, `if:` conditions, or runner variables, since these control which events run and with what token grants.
- Check `persist-credentials`, `fetch-depth`, and artifact `if-no-files-found` settings when changing checkout or upload steps.
- In `.github/workflows/muse-review.yml`, check changes to the `.git/info/exclude` list, the root-owned Bun install path, and the environment passed to `muse-ci.ts`, including empty-string handling for `HEAD_REF` when `github.actor` is `muse-code-review[bot]`.
- In `.github/actions/scratch-postgres/action.yml`, check the exported variable name `SUBSTRATE_TEST_PG_URL`, the database default, and the port and socket-directory arguments passed to `pg_ctl`, since consumers receive them only through `$GITHUB_ENV`.
- In `.github/dependabot.yml`, check removals from the `ignore` list and changes to directories, since each ecosystem entry is scoped to specific paths.

<!-- openwiki:generated -->

## Files

- `.github/actions/install-uv/action.yml`
- `.github/actions/scratch-postgres/action.yml`
- `.github/dependabot.yml`
- `.github/workflows/bazel.yml`
- `.github/workflows/binaries.yml`
- `.github/workflows/ci.yml`
- `.github/workflows/hindsight-lag.yml`
- `.github/workflows/muse-review.yml`
- `.github/workflows/openwiki.yml`
