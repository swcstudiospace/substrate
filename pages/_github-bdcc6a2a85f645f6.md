<!-- openwiki:v1 {"module":".github","sourcesHash":"e9eac21755560227f64f59764e9e65487e8797adccc765503781dddb75776dae","sourceSha":"28efc461a8f7ed96b74997fe70ee5d1462c01b76","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the repository's GitHub Actions automation, including reusable composite actions, verification and release workflows, automated review and wiki generation, and dependency-update configuration.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It is invoked by the `python-quality` and `verify` jobs in `.github/workflows/ci.yml`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). The `verify` job in `.github/workflows/ci.yml` invokes it to start Postgres and, in an `always()` step, to stop it with `mode: stop`. On `start` it appends `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV`.
- `.github/workflows/bazel.yml` runs on pull requests, pushes to `main`, and `workflow_dispatch`. `.github/workflows/ci.yml` runs on pull requests, pushes to `main`, a weekly schedule, and `workflow_dispatch`. `.github/workflows/binaries.yml` and `.github/workflows/hindsight-lag.yml` have no pull-request trigger; `binaries.yml` is dispatch-only, `hindsight-lag.yml` is scheduled and dispatchable. `.github/workflows/muse-review.yml` runs on pull-request `opened`, `synchronize`, and `reopened` events and on dispatch with required `pr_number` and optional `head_ref`, `head_sha`, and `head_author`; its resolve step outputs `number`, `ref`, `sha`, and `author`. `.github/workflows/openwiki.yml` runs on pushes to `main` and dispatch with `max_pages` (default `"30"`); its `build` job outputs `publishable`.
- `.github/dependabot.yml` configures weekly updates for `github-actions` and `bun` in `/` and for `pip` in `/packages/miner` and `/packages/dispatcher`.

## Contracts

- `.github/actions/install-uv/action.yml` runs under `set -euo pipefail`, downloads a fixed uv 0.13.4 tarball with retries, and runs `sha256sum -c -` against a hardcoded digest before extracting it, appending `$RUNNER_TEMP` to `$GITHUB_PATH`, and invoking `uv --version`.
- `.github/actions/scratch-postgres/action.yml` exits 1 when no `initdb` is found under `/usr/lib/postgresql/*/bin` after its install attempts, when any of `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is missing from `PATH`, or when `mode` is neither `start` nor `stop`. On `start` it binds a Python socket to `127.0.0.1:0` to obtain a port, starts the cluster with `listen_addresses=127.0.0.1`, and creates the requested database. On `stop` it only invokes `pg_ctl stop` when `$RUNNER_TEMP/scratch-pg/data/postmaster.pid` exists.
- `.github/workflows/bazel.yml` fails before Bazel setup if a tracked path case-insensitively equal to `user.bazelrc` exists or if any tracked entry has git mode `120000`; it fails after `bazel mod deps --lockfile_mode=update` if `MODULE.bazel.lock` is dirty. Its lockfile upload uses `if: always()` and `continue-on-error: true`.
- Jobs in `.github/workflows/ci.yml`, `.github/workflows/binaries.yml`, and `.github/workflows/hindsight-lag.yml` are conditioned on `vars.CI_ENABLED == 'true'`. Several `ci.yml` jobs and the `bazel` and `muse-review` jobs exclude pull requests whose head repository differs from `github.repository`. `ci.yml` sets top-level `permissions: contents: read`; `muse-review.yml` sets read-only top-level permissions but grants its job `contents: write`, `checks: write`, and `pull-requests: write`; the `publish` job in `openwiki.yml` has `contents: write` while `build` has `contents: read`.
- In `.github/workflows/openwiki.yml`, the `build` job only runs when `github.ref == 'refs/heads/main'`, sets `publishable=true` only when the generator exit status is 0 or 1, and the `publish` job and artifact-upload step require that output. The publish step replaces `index.md` and `pages`, exits 0 without committing when the staged diff is empty, otherwise commits and pushes `openwiki`.
- In `.github/workflows/muse-review.yml`, PR resolution exits 1 if `gh pr view` fails or if number, ref, sha, or author remains empty. Muse manifest handling exits 1 when no Linux x86 artifact with URL and SHA-256 is found or when that SHA-256 differs from the pinned `MUSE_SHA256`, and the downloaded file is then checked with `sha256sum -c`. Qwen credential installation exits 1 on invalid JSON or non-object `settings`/`credentials`.

## Connections

- Workflows pin third-party actions by full SHA, including `actions/checkout`, `oven-sh/setup-bun` with Bun `1.4.0`, `bazel-contrib/setup-bazel`, `actions/cache`, `actions/upload-artifact`, `actions/download-artifact`, `actions/setup-python`, and `actions/setup-node` where used.
- `.github/workflows/ci.yml` depends on `.github/actions/install-uv/action.yml`, `.github/actions/scratch-postgres/action.yml`, `scripts/audit-gate.ts`, `infra/spacetime-control-plane`, `infra/spacetime-live-board`, and pinned Databend and NATS container digests in the `live-stores` job. `.github/workflows/hindsight-lag.yml` runs `scripts/hindsight-lag.ts`. `.github/workflows/muse-review.yml` checks out `swcstudiospace/ultrathink` at `REVIEWER_REF` and runs `.muse-reviewer/src/ship/muse-ci.ts`. `.github/workflows/openwiki.yml` fetches the same repository at a pinned commit and runs `src/wiki/cli.ts` from `$RUNNER_TEMP/generator`.
- Variables referenced include `CI_ENABLED`, `CI_RUNNER`, `CI_REVIEW_RUNNER`, `BOOT_GATE`, `ULTRATHINK_OPENROUTER_MODEL`, `ULTRATHINK_CLAUDE_REVIEW_MODEL`, and `ULTRATHINK_DEEPSEEK_REVIEW_MODEL`. Secrets referenced include `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `MUSE_BOT_APP_ID`, `MUSE_BOT_PRIVATE_KEY`, `MUSE_PANEL_SECRET`, `SUBSTRATE_URL`, and `SUBSTRATE_TOKEN`, plus `GITHUB_TOKEN`.

## Review notes

- Check that paired pins stay consistent: the uv URL and digest in `.github/actions/install-uv/action.yml`, the Muse `MUSE_VERSION`/`MUSE_SHA256` pair duplicated in `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, `REVIEWER_REF` in `muse-review.yml`, the generator commit in `openwiki.yml`, and the gitleaks version and digest in `ci.yml`.
- Check any change to job `if:` conditions against the fork-pull-request exclusions, the `CI_ENABLED` gate, and schedule exclusions, and any change to `permissions:` against the read-only top-level defaults in `ci.yml`, `bazel.yml`, `hindsight-lag.yml`, and `openwiki.yml`.
- Check `concurrency` changes: `bazel.yml` and `ci.yml` use `cancel-in-progress: true`, while `muse-review.yml`, `openwiki.yml`, and `hindsight-lag.yml` use `false`.
- In `.github/actions/scratch-postgres/action.yml`, check changes to the `/usr/lib/postgresql/*/bin` scan order, the `postgresql-$major-pgvector` install, and the `SUBSTRATE_TEST_PG_URL` port and database interpolation.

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
