<!-- openwiki:v1 {"module":".github","sourcesHash":"6dcec2973ce9c0383ab4459872c6c872bdf85331c22d2ec8c499f7b48ab773c0","sourceSha":"fafdf96bdddd20521ced143055dbef331eb37a38","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the repository's GitHub Actions automation, including reusable composite actions, CI and review workflows, generated wiki publishing, and dependency-update configuration.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. `.github/workflows/ci.yml` calls it in the `python-quality` and `verify` jobs.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). `.github/workflows/ci.yml` calls it to start PostgreSQL before tests and with `mode: stop` in an `always()` cleanup step.
- `.github/workflows/ci.yml` runs on pull requests, pushes to `main`, a Monday 03:17 UTC schedule, and manual dispatch. Its jobs are `python-quality`, `secret-scan`, `verify`, `dependency-audit`, `boot-gate`, and `live-stores`.
- `.github/workflows/bazel.yml` runs on pull requests, pushes to `main`, and manual dispatch, executing Bazel build and test jobs.
- `.github/workflows/binaries.yml` is manual-dispatch only and uploads executables built from `dist/bin`.
- `.github/workflows/hindsight-lag.yml` runs on a Monday 04:43 UTC schedule and manual dispatch, with `lag` and conditional `report-failure` jobs invoking `scripts/hindsight-lag.ts`.
- `.github/workflows/muse-review.yml` runs on pull-request `opened`, `synchronize`, and `reopened` events, or manual dispatch with `pr_number` and optional `head_ref`, `head_sha`, and `head_author`.
- `.github/workflows/openwiki.yml` runs on pushes to `main` or manual dispatch with `max_pages` (default `"30"`), splitting work between `build` and `publish` jobs.
- `.github/dependabot.yml` configures weekly updates for `github-actions`, `bun`, and `pip`, with an open-pull-request limit of 3 per ecosystem.

## Contracts

- Most workflows set top-level `permissions: contents: read` and `persist-credentials: false` on checkout. `.github/workflows/muse-review.yml` grants its review job `contents: write`, `checks: write`, and `pull-requests: write`; `.github/workflows/openwiki.yml` grants only its `publish` job `contents: write`.
- Jobs in `.github/workflows/ci.yml`, `.github/workflows/binaries.yml`, and `.github/workflows/hindsight-lag.yml` are gated on `vars.CI_ENABLED == 'true'`. Several CI jobs also exclude fork pull requests and scheduled runs by job-level `if` conditions.
- `.github/workflows/bazel.yml` fails before Bazel runs if a tracked `user.bazelrc` or any tracked symlink exists, and fails if `bazel mod deps --lockfile_mode=update` leaves `MODULE.bazel.lock` changed. Its cache saves only for non-pull-request runs on `refs/heads/main`.
- `.github/actions/install-uv/action.yml` downloads uv `0.13.4`, verifies a hard-coded SHA-256 with `sha256sum -c -` under `set -euo pipefail`, extracts it into `RUNNER_TEMP`, appends `RUNNER_TEMP` to `GITHUB_PATH`, and runs `uv --version`.
- `.github/actions/scratch-postgres/action.yml` searches `/usr/lib/postgresql/*/bin` for `initdb`, falls back to `apt-get` installs of `postgresql-16`, `postgresql-17`, or `postgresql`, and exits 1 if no binaries are found. In `start` mode it checks for `vector.control`, installs the matching `postgresql-$major-pgvector` package if missing, verifies `initdb`, `pg_ctl`, `pg_isready`, and `createdb`, picks a free loopback port, runs `initdb` with trust auth, starts the cluster, creates the database, and appends `SUBSTRATE_TEST_PG_URL` to `GITHUB_ENV`. In `stop` mode it runs `pg_ctl stop` only if `postmaster.pid` exists; any other mode exits 1.
- `.github/workflows/muse-review.yml` resolves missing PR coordinates with `gh pr view` and exits 1 if number, ref, SHA, or author remains empty. It installs a root-owned Bun `1.4.0` binary after SHA-256 verification, fails if the target binary already exists, and verifies the Muse binary against the pinned `MUSE_SHA256` before installation.
- `.github/workflows/openwiki.yml` runs its `build` job only on `refs/heads/main`, marks output `publishable` only for generator exit codes 0 or 1, and runs `publish` only when that output is `true`. The `publish` job replaces `index.md` and `pages/` from the downloaded artifact and exits without committing when there is no staged diff.
- `.github/dependabot.yml` groups `minor` and `patch` updates. For `bun`, it ignores major updates to `typescript` and major and minor updates to `@​rivet-dev/agentos`, `@​rivet-dev/agentos-sandbox`, `@​agentos-software/claude-code`, and `sandbox-agent`.

## Connections

- Workflows pin third-party actions by full commit SHA, including `actions/checkout`, `actions/upload-artifact`, `actions/cache`, `oven-sh/setup-bun`, and `bazel-contrib/setup-bazel`, and pin Bun to `1.4.0` in several jobs.
- `.github/workflows/ci.yml` depends on `.github/actions/install-uv/action.yml`, `.github/actions/scratch-postgres/action.yml`, Bun, `uvx` with pinned `ruff` and `mypy`, a pinned `gitleaks` release, and Docker images pinned by digest in the `live-stores` job.
- `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` check out `swcstudiospace/ultrathink` at pinned commits and download the Muse binary from `lookaside.facebook.com`.
- `.github/workflows/muse-review.yml` passes repository secrets for Muse, Qwen, OpenRouter, Anthropic, DeepSeek, Substrate, and bot-app credentials into the review step environment.
- `.github/dependabot.yml` covers `pip` directories `/packages/miner` and `/packages/dispatcher`.

## Review notes

- Check that any version bump updates its paired hash or pinned reference in the same change: uv and its SHA-256 in `.github/actions/install-uv/action.yml`, Bun and `BUN_SHA256` in `.github/workflows/muse-review.yml`, `MUSE_VERSION` and `MUSE_SHA256` in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, and reviewer or generator SHAs.
- Check job-level `if` conditions, `CI_ENABLED` and `BOOT_GATE` gates, fork pull-request exclusions, and concurrency settings when triggers or guards change.
- Check any expansion of `permissions`, secret usage, credential-file handling, or `persist-credentials` changes, especially in `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`.
- In `.github/actions/scratch-postgres/action.yml`, check port selection, cleanup of `RUNNER_TEMP/scratch-pg`, the `stop` path when no cluster exists, and the exported `SUBSTRATE_TEST_PG_URL` format.
- In `.github/dependabot.yml`, check that ignore rules and grouped update types still cover only the listed dependencies and ecosystems.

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
