<!-- openwiki:v1 {"module":".github","sourcesHash":"04d3e08ae5af322dde828dcde4956a5ef34976d86ede41f956d5f4bbbf3a0896","sourceSha":"e4db7a0f01058bde2af7457ccbc4959a333b9c8c","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the GitHub Actions automation, reusable composite actions, and dependency-update configuration for CI, builds, review, and wiki publishing.

## Interface

- `.github/actions/install-uv/action.yml`: Composite action with no inputs; downloads uv `0.13.4` for `x86_64-unknown-linux-gnu`, appends `$RUNNER_TEMP` to `$GITHUB_PATH`. Called by `python-quality` and `verify` jobs in `.github/workflows/ci.yml`.
- `.github/actions/scratch-postgres/action.yml`: Composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`); `start` writes `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV`. Called by the `verify` job in `.github/workflows/ci.yml` for start and, with `mode: stop`, for stop.
- `.github/workflows/ci.yml`: Triggers on `pull_request`, `push` to `main`, weekly cron `17 3 * * 1`, and `workflow_dispatch`; jobs `python-quality`, `secret-scan`, `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/bazel.yml`: Triggers on `pull_request`, `push` to `main`, and `workflow_dispatch`; single `bazel` job.
- `.github/workflows/binaries.yml`: `workflow_dispatch` only; single `build` job uploading artifact `substrate-binaries` from `dist/bin`.
- `.github/workflows/hindsight-lag.yml`: Triggers on cron `43 4 * * 1` and `workflow_dispatch`; jobs `lag` and `report-failure`.
- `.github/workflows/muse-review.yml`: Triggers on `pull_request` types `opened`, `synchronize`, `reopened`, and `workflow_dispatch` with inputs `pr_number`, `head_ref`, `head_sha`, `head_author`; single `muse-review` job.
- `.github/workflows/openwiki.yml`: Triggers on `push` to `main` and `workflow_dispatch` with input `max_pages` (default `"30"`); jobs `build` (outputs `publishable`) and `publish`.
- `.github/dependabot.yml`: Weekly updates for `github-actions` at `/`, `bun` at `/`, and `pip` at `/packages/miner` and `/packages/dispatcher`, each with `open-pull-requests-limit: 3` and a `minor-and-patch` group.

## Contracts

- `.github/actions/install-uv/action.yml` runs with `set -euo pipefail`, verifies a hard-coded SHA-256 with `sha256sum -c -` before extracting, and runs `uv --version` after install.
- `.github/actions/scratch-postgres/action.yml` exits `1` on unknown `mode`, when no `initdb` is found under `/usr/lib/postgresql/*/bin` after install attempts, or when `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is not on `PATH`; `stop` only calls `pg_ctl stop` when `$RUNNER_TEMP/scratch-pg/data/postmaster.pid` exists. Start binds the socket directory to the cluster directory, sets `listen_addresses=127.0.0.1`, `fsync=off`, `--auth=trust`, and obtains the port by binding port `0` with Python.
- `.github/workflows/ci.yml`, `.github/workflows/bazel.yml`, `.github/workflows/binaries.yml`, and `.github/workflows/hindsight-lag.yml` gate jobs on `vars.CI_ENABLED == 'true'` where shown in the source; `.github/workflows/ci.yml` and `.github/workflows/muse-review.yml` skip fork pull requests by comparing head repository to the base repository. Top-level `permissions` are `contents: read` in the workflows shown, with job-level widening only in `.github/workflows/muse-review.yml` (`contents: write`, `checks: write`, `pull-requests: write`), `.github/workflows/hindsight-lag.yml` (`issues: write`), and `.github/workflows/openwiki.yml` `publish` (`contents: write`).
- `.github/workflows/bazel.yml` exits `1` if `git ls-files` lists `user.bazelrc` (case-insensitive) or any tracked symlink (mode `120000`), and exits `1` if `MODULE.bazel.lock` changes after `bazel mod deps --lockfile_mode=update`. Cache save is restricted to non-pull-request events on `refs/heads/main`.
- `.github/workflows/muse-review.yml` exits `1` when PR coordinates remain empty after event, input, and `gh pr view` resolution, when the Muse manifest lacks a linux x86 artifact with URL and SHA-256, or when the manifest SHA-256 differs from `MUSE_SHA256`; credentials steps write `auth.json` files with mode `0600` where the code sets it.
- `.github/workflows/openwiki.yml` `build` runs only when `github.ref == 'refs/heads/main'`, sets `publishable=true` only when the wiki CLI exits `0` or `1`, and `publish` runs only when `publishable == 'true'`; `publish` replaces `index.md` and `pages` in the wiki checkout and exits `0` without committing when the staged diff is empty.

## Connections

- External actions pinned by full SHA in the workflows shown include `actions/checkout`, `bazel-contrib/setup-bazel`, `oven-sh/setup-bun` with Bun `1.4.0`, `actions/cache`, `actions/upload-artifact`, `actions/download-artifact`, `actions/setup-python`, and `actions/setup-node`.
- `.github/workflows/ci.yml` depends on Bun, `tsc`, Biome, `uvx ruff@​0.17.8`, `mypy@​1.18.2`, `gitleaks` `v8.30.1` verified by SHA-256, and `scripts/audit-gate.ts`, `scripts/verify.ts`, and the local composite actions above. Runners resolve as `${{ vars.CI_RUNNER || 'ubuntu-latest' }}` in most jobs; `.github/workflows/binaries.yml` hard-codes `ubuntu-latest`, and `.github/workflows/muse-review.yml` uses `${{ vars.CI_REVIEW_RUNNER || 'ubuntu-24.04' }}`.
- `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` fetch a Muse binary from `lookaside.facebook.com` using pinned `MUSE_VERSION` `1.4.18-R8587.1` and `MUSE_SHA256`; `.github/workflows/muse-review.yml` also checks out `swcstudiospace/ultrathink` at `REVIEWER_REF` `aa65293ccc1069cd371b7158a594ee31d0d3ed46` and runs `.muse-reviewer/src/ship/muse-ci.ts`, while `.github/workflows/openwiki.yml` fetches `swcstudiospace/ultrathink` commit `cadc01fe66a4639ad4e84a52a565c769e1e61757` and runs `src/wiki/cli.ts` from `$RUNNER_TEMP/generator`.
- Secrets referenced include `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, `MUSE_BOT_APP_ID`, `MUSE_BOT_PRIVATE_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `SUBSTRATE_URL`, `SUBSTRATE_TOKEN`, and `MUSE_PANEL_SECRET` in `.github/workflows/muse-review.yml`, and `MUSE_AUTH_JSON` in `.github/workflows/openwiki.yml`.

## Review notes

- Check that any change to a pinned version, SHA, or `REVIEWER_REF` updates every copy: the Muse binary pin appears in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, and the generator SHA appears in both the header and the clone step of `.github/workflows/openwiki.yml`.
- Check the `if:` guards and `concurrency` blocks when triggers change, especially fork-pull-request exclusion in `.github/workflows/ci.yml` and `.github/workflows/muse-review.yml`, and `cancel-in-progress: false` in `.github/workflows/muse-review.yml`, `.github/workflows/hindsight-lag.yml`, and `.github/workflows/openwiki.yml`.
- Check that checkout steps keep `persist-credentials: false` where the source sets it, and that new steps do not widen job-level `permissions` beyond what the job code uses.
- Check ordering around `.github/actions/scratch-postgres/action.yml`: start precedes test steps in `.github/workflows/ci.yml`, and stop is guarded by `if: always()`.
- Check `.github/dependabot.yml` limits and grouping when adding a new package ecosystem or directory.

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
