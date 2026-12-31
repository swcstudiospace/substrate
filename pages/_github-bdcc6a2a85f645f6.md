<!-- openwiki:v1 {"module":".github","sourcesHash":"465ccb3efd551adbb3bd716f2abd84dccd5d74b047b22699d25d0a0e0933a1f1","sourceSha":"dc6ec11a0241c9363846494d594c183cfaae1ece","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains the repository's GitHub Actions workflows, two local composite actions, and Dependabot configuration under `.github`.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It downloads uv 0.13.4, verifies its SHA-256, extracts it into `RUNNER_TEMP`, appends that directory to `GITHUB_PATH`, and runs `uv --version`. `.github/workflows/ci.yml` calls it in `python-quality` and `verify`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). On `start` it writes `SUBSTRATE_TEST_PG_URL` to `GITHUB_ENV`; on `stop` it attempts shutdown. `.github/workflows/ci.yml` calls it to start Postgres in `verify` and to stop it in an `always()` step.
- `.github/workflows/bazel.yml` runs on pull requests, pushes to `main`, and `workflow_dispatch`. `.github/workflows/binaries.yml` runs only on `workflow_dispatch`. `.github/workflows/ci.yml` runs on pull requests, pushes to `main`, a Monday 03:17 UTC schedule, and `workflow_dispatch`. `.github/workflows/hindsight-lag.yml` runs on a Monday 04:43 UTC schedule and `workflow_dispatch`. `.github/workflows/muse-review.yml` runs on pull-request `opened`, `synchronize`, and `reopened`, plus `workflow_dispatch` with required `pr_number` and optional `head_ref`, `head_sha`, and `head_author`. `.github/workflows/openwiki.yml` runs on pushes to `main` and `workflow_dispatch` with `max_pages` defaulting to `30`.
- `.github/dependabot.yml` configures weekly updates for `github-actions`, `bun`, and `pip` in `/packages/miner` and `/packages/dispatcher`, with `open-pull-requests-limit: 3` and minor/patch grouping. For `bun` it ignores major updates to `typescript` and major/minor updates to `@​rivet-dev/agentos`, `@​rivet-dev/agentos-sandbox`, `@​agentos-software/claude-code`, and `sandbox-agent`.

## Contracts

- Most workflows set top-level `permissions: contents: read` and check out with `persist-credentials: false`. Exceptions in the source include job-level write permissions in `.github/workflows/muse-review.yml` (`contents`, `checks`, `pull-requests`), `issues: write` in `.github/workflows/hindsight-lag.yml`, and `contents: write` only in the `publish` job of `.github/workflows/openwiki.yml`.
- `.github/actions/install-uv/action.yml` runs with `set -euo pipefail`, retries the download, and runs `sha256sum -c -` before extracting the archive.
- In `.github/actions/scratch-postgres/action.yml`, `start` searches `/usr/lib/postgresql/*/bin` for `initdb`, falls back to `apt-get install` for `postgresql-16`, `postgresql-17`, or `postgresql`, exits `1` if no binaries are found, checks for `vector.control` for the detected major version, verifies `initdb`, `pg_ctl`, `pg_isready`, and `createdb` are on `PATH`, removes `$RUNNER_TEMP/scratch-pg`, picks a port by binding `127.0.0.1:0` in Python, runs `initdb --auth=trust`, starts Postgres with `listen_addresses=127.0.0.1` and `fsync=off`, waits with `pg_isready`, and creates the database. `stop` runs `pg_ctl stop` only if `postmaster.pid` exists. Any other `mode` exits `1`.
- `.github/workflows/bazel.yml` exits `1` before Bazel runs if `git ls-files` contains `user.bazelrc` case-insensitively or any tracked entry with mode `120000`. It then runs `bazel mod deps --lockfile_mode=update` and exits `1` if `MODULE.bazel.lock` changes. Cache saving is restricted to non-pull-request runs on `refs/heads/main`.
- `.github/workflows/ci.yml` gates jobs on `vars.CI_ENABLED == 'true'`, excludes fork pull requests from several jobs, excludes `schedule` from several jobs, and restricts `secret-scan` to pushes and same-repository pull requests. `dependency-audit` excludes pull requests. `boot-gate` also requires `vars.BOOT_GATE == 'true'` and sets `continue-on-error: true`.
- `.github/workflows/muse-review.yml` sets `cancel-in-progress: false`, resolves empty PR coordinates through `gh pr view`, exits `1` if coordinates remain empty, verifies the downloaded Bun archive against a pinned SHA-256 and the release `SHASUMS256.txt`, refuses to install if `$BUN_DIR/bun` already exists, requires the Muse manifest SHA-256 to match `MUSE_SHA256` before downloading the artifact, and runs the driver with an empty Bun config under `$RUNNER_TEMP/driver-config`, `--env-file=/dev/null`, `--no-install`, and a `tsconfig` override.
- `.github/workflows/openwiki.yml` restricts `build` to `refs/heads/main`, fetches the generator by pinned commit OID, sets `publishable=true` only when the wiki CLI exit status is `0` or `1`, and makes `publish` depend on that output. `publish` replaces `index.md` and `pages`, then exits without pushing if the staged diff is empty.

## Connections

- Workflows call the local actions `./.github/actions/install-uv` and `./.github/actions/scratch-postgres`, external actions for checkout, Bun, Bazel, caching, artifact upload/download, Python, and Node, and repository commands including `bun run verify`-adjacent steps in `.github/workflows/ci.yml`, `bun run build:binaries`, `bun scripts/audit-gate.ts`, `bun run gate:boot`, and `bun scripts/hindsight-lag.ts`.
- `.github/workflows/ci.yml` starts Docker containers for Databend and NATS by pinned digest in `live-stores` and removes them in an `always()` step.
- `.github/workflows/muse-review.yml` checks out `swcstudiospace/ultrathink` at `REVIEWER_REF` into `.muse-reviewer` and runs `.muse-reviewer/src/ship/muse-ci.ts`. `.github/workflows/openwiki.yml` clones the same repository at a pinned SHA and runs `src/wiki/cli.ts` from `$RUNNER_TEMP/generator`.
- Both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` download the Muse binary from a lookaside manifest URL using `MUSE_VERSION` and `MUSE_SHA256` values stated in each file.

## Review notes

- Check that version and hash pins move together: uv and gitleaks downloads, Bun setup versions, the root-owned Bun SHA-256 in `.github/workflows/muse-review.yml`, and the duplicated `MUSE_VERSION`/`MUSE_SHA256` pair in `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`.
- Check any change to `permissions`, `persist-credentials`, fork-pull-request `if` conditions, `CI_ENABLED`/`BOOT_GATE` gates, runner variables (`CI_RUNNER`, `CI_REVIEW_RUNNER`), or `concurrency` settings.
- Check that `.github/workflows/ci.yml` still stops the scratch Postgres in an `always()` step and that changes to `.github/actions/scratch-postgres/action.yml` preserve the `postmaster.pid` check and invalid-mode failure.
- Check Dependabot ignore entries in `.github/dependabot.yml` against the grouped minor/patch updates, and check artifact paths and `if-no-files-found` behavior in `.github/workflows/binaries.yml` and `.github/workflows/openwiki.yml` when build outputs change.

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
