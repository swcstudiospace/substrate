<!-- openwiki:v1 {"module":".github","sourcesHash":"a89062cdac014aabdd9c3e93fc88223c5b2293204d6fb59ed6c608373685fea7","sourceSha":"87253f18c35f2418ed2c7eb64b368c437b2b19fb","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines the repository's GitHub Actions workflows, two local composite actions, and Dependabot configuration.

## Interface

- `.github/actions/install-uv/action.yml`: composite action with no inputs. Downloads uv, verifies its SHA-256, extracts it into `RUNNER_TEMP`, and appends that directory to `GITHUB_PATH`. Called by the `python-quality` and `verify` jobs in `.github/workflows/ci.yml`.
- `.github/actions/scratch-postgres/action.yml`: composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). In `.github/workflows/ci.yml`, `verify` calls it with defaults before tests and with `mode: stop` in an `always()` step afterwards. On `start` it writes `SUBSTRATE_TEST_PG_URL` to `GITHUB_ENV`.
- `.github/workflows/bazel.yml`: runs on pull requests, pushes to `main`, and `workflow_dispatch`; single `bazel` job running `bazel build //...` and `bazel test //...`.
- `.github/workflows/binaries.yml`: `workflow_dispatch` only; single `build` job running `bun run build:binaries` and uploading `dist/bin`.
- `.github/workflows/ci.yml`: runs on pull requests, pushes to `main`, a Monday 03:17 cron, and `workflow_dispatch`. Jobs are `python-quality`, `secret-scan`, `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/hindsight-lag.yml`: Monday 04:43 cron and `workflow_dispatch`; jobs `lag` and `report-failure`, both invoking `scripts/hindsight-lag.ts`.
- `.github/workflows/muse-review.yml`: runs on pull requests (`opened`, `synchronize`, `reopened`) and `workflow_dispatch` with required input `pr_number` and optional `head_ref`, `head_sha`, `head_author`. Its `muse-review` job invokes `.muse-reviewer/src/ship/muse-ci.ts` from a second checkout.
- `.github/workflows/openwiki.yml`: runs on pushes to `main` and `workflow_dispatch` with input `max_pages` (default `"30"`). Job `build` produces an `openwiki` artifact and output `publishable`; job `publish` consumes it.
- `.github/dependabot.yml`: version 2 config with weekly updates, `open-pull-requests-limit: 3`, and `minor`/`patch` grouping for `github-actions` (`/`), `bun` (`/`), `pip` (`/packages/miner`, `/packages/dispatcher`), and `cargo` (`/tools/expander-ledger-proof`).

## Contracts

- Most jobs in `.github/workflows/ci.yml`, `.github/workflows/binaries.yml`, and `.github/workflows/hindsight-lag.yml` are conditioned on `vars.CI_ENABLED == 'true'`; several also exclude scheduled runs or fork pull requests via `github.event.pull_request.head.repo.full_name == github.repository`.
- Top-level permissions are `contents: read` in `.github/workflows/bazel.yml`, `.github/workflows/binaries.yml`, `.github/workflows/ci.yml`, and `.github/workflows/openwiki.yml`. `.github/workflows/muse-review.yml` grants `contents: write`, `checks: write`, and `pull-requests: write` only at job level. Checkouts shown use `persist-credentials: false`.
- Pins are enforced in code: `.github/actions/install-uv/action.yml` checks SHA-256 `2b428396…344f` for uv 0.13.4 before extraction; the `secret-scan` job in `.github/workflows/ci.yml` checks a SHA-256 for gitleaks 8.30.1; Bun is set to `1.4.0` in multiple workflows; Python tools are invoked as `ruff@​0.17.8`, `mypy@​1.18.2`, `httpx==0.28.1`, `pytest==9.1.1`.
- `.github/actions/scratch-postgres/action.yml` exits 1 when no PostgreSQL binaries are found, when required tools are absent after install, or when `mode` is neither `start` nor `stop`. On `start` it binds a Python socket to `127.0.0.1` port 0 to obtain a port, starts PostgreSQL with `listen_addresses=127.0.0.1`, and creates the requested database. On `stop` it only runs `pg_ctl … stop` when `$RUNNER_TEMP/scratch-pg/data/postmaster.pid` exists.
- `.github/workflows/bazel.yml` fails before Bazel runs if `git ls-files` contains `user.bazelrc` (case-insensitive) or any tracked entry with mode `120000`. It also fails if `bazel mod deps --lockfile_mode=update` leaves `MODULE.bazel.lock` dirty in `git status`.
- `.github/workflows/muse-review.yml` fails if PR number, ref, SHA, or author remain empty after event/input resolution and a `gh pr view` fallback. Its Muse install step exits 1 if the downloaded manifest has no Linux x86 artifact with URL and SHA-256, or if that SHA-256 differs from `MUSE_SHA256`, and then runs `sha256sum -c` on the downloaded binary.
- `.github/workflows/openwiki.yml` restricts `build` to `github.ref == 'refs/heads/main'`, sets `publishable=true` only when the generator exit status is 0 or 1, and `publish` runs only when that output is `true`. `publish` has no checkout step and replaces `index.md` and `pages` from the artifact before committing.

## Connections

- Workflows depend on GitHub-provided values including `RUNNER_TEMP`, `GITHUB_PATH`, `GITHUB_ENV`, `GITHUB_OUTPUT`, `GITHUB_REPOSITORY`, and repository variables `CI_ENABLED`, `CI_RUNNER`, `CI_REVIEW_RUNNER`, and `BOOT_GATE`.
- `.github/workflows/ci.yml` invokes repository entry points including `bun install --frozen-lockfile`, `bunx tsc --noEmit`, `bunx biome lint`, `bun test`, `bun run --cwd infra/spacetime-control-plane verify`, `bun run check:phase-close`, `bun scripts/audit-gate.ts`, and `bun run gate:boot`.
- `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` fetch external sources: `swcstudiospace/ultrathink` at pinned refs (`REVIEWER_REF` `4a62074d…6218f` for review; commit `cadc01fe…e61757` cloned for the wiki generator) and a Muse manifest and binary from `lookaside.facebook.com`.
- `.github/workflows/muse-review.yml` reads secrets including `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, `MUSE_BOT_APP_ID`, `MUSE_BOT_PRIVATE_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `SUBSTRATE_URL`, `SUBSTRATE_TOKEN`, and `MUSE_PANEL_SECRET`. `.github/workflows/openwiki.yml` reads `MUSE_AUTH_JSON` and uses `github.token`.
- `.github/actions/scratch-postgres/action.yml` depends on PostgreSQL binaries under `/usr/lib/postgresql/*/bin`, `apt-get` as a fallback installer, `python3`, and the `vector.control` extension file under `/usr/share/postgresql/<​major>/extension/`.

## Review notes

- When changing a pinned version or hash, check for duplicated pins: the Muse `MUSE_VERSION`/`MUSE_SHA256` pair appears in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, and the generator SHA appears in both the header and the clone step of `.github/workflows/openwiki.yml`.
- Recheck every `if:` guard when triggers change, especially the `CI_ENABLED`, fork-repository, schedule-exclusion, and `BOOT_GATE` conditions in `.github/workflows/ci.yml`, and the job-level permission block in `.github/workflows/muse-review.yml` against the top-level read grants.
- In `.github/workflows/muse-review.yml`, verify `.git/info/exclude` still covers every reviewer or driver artifact created in the workspace, since the driver is invoked with the pull-request tree as its working directory and with an emptied temporary `bunfig.toml`, `--env-file=/dev/null`, and a `tsconfig` override.
- In `.github/actions/scratch-postgres/action.yml`, check the major-version derivation from `pg_bin` and the matching `postgresql-$major-pgvector` package name whenever the binary search order changes.
- In `.github/workflows/openwiki.yml`, confirm the `publishable` gate and the artifact paths (`index.md`, `pages/*.md`) stay aligned between the upload step in `build` and the copy step in `publish`.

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
