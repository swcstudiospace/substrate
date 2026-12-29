<!-- openwiki:v1 {"module":".github","sourcesHash":"22d896488f010edcacdcf5f79c31a4e5e60478f0886b0b9471423e933de3d48d","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines GitHub Actions automation for CI verification, binary builds, automated code review, wiki generation, and dependency updates.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It downloads uv 0.13.4, verifies its SHA-256, extracts it to `RUNNER_TEMP`, appends that path to `GITHUB_PATH`, and runs `uv --version`. `.github/workflows/ci.yml` calls it in `python-quality` and `verify`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). On `start` it writes the PostgreSQL binary directory to `GITHUB_PATH` and writes `SUBSTRATE_TEST_PG_URL` to `GITHUB_ENV`; on `stop` it attempts shutdown if `postmaster.pid` exists. `.github/workflows/ci.yml` calls it in `verify`, including an `always()` stop step.
- `.github/workflows/bazel.yml` runs on pull requests, pushes to `main`, and `workflow_dispatch`; it builds and tests with `bazel build //... --config=ci` and `bazel test //... --config=ci`.
- `.github/workflows/binaries.yml` runs only on `workflow_dispatch`; it runs `bun run build:binaries` and uploads `dist/bin` as `substrate-binaries`.
- `.github/workflows/ci.yml` runs on pull requests, pushes to `main`, a Monday cron, and `workflow_dispatch`, with jobs `python-quality`, `secret-scan`, `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/hindsight-lag.yml` runs on a Monday cron and `workflow_dispatch`; jobs `lag` and `report-failure` invoke `bun scripts/hindsight-lag.ts`.
- `.github/workflows/muse-review.yml` runs on pull-request open/synchronize/reopen and `workflow_dispatch` with inputs `pr_number`, `head_ref`, `head_sha`, and `head_author`; it resolves PR coordinates into step outputs, checks out that SHA, and runs `.muse-reviewer/src/ship/muse-ci.ts`.
- `.github/workflows/openwiki.yml` runs on pushes to `main` and `workflow_dispatch` with input `max_pages` (default `"30"`); `build` writes wiki files and emits output `publishable`, and `publish` consumes that output and pushes to branch `openwiki`.
- `.github/dependabot.yml` configures weekly updates for `github-actions`, `bun`, and `pip` in `/packages/miner` and `/packages/dispatcher`, each limited to 3 open pull requests and grouping minor and patch updates.

## Contracts

- Most shell steps use `set -euo pipefail`; checksum failures, missing tools, invalid `scratch-postgres` mode, unresolved PR coordinates, and credential preflight failures exit nonzero.
- `.github/actions/install-uv/action.yml` and the `secret-scan` job in `.github/workflows/ci.yml` verify downloads with `sha256sum -c -` before extraction or execution.
- `.github/workflows/bazel.yml` fails if `git ls-files` contains `user.bazelrc` (case-insensitive) or any tracked symlink entry `120000`, and fails if `MODULE.bazel.lock` changes after `bazel mod deps --lockfile_mode=update`.
- `.github/workflows/ci.yml` and `.github/workflows/binaries.yml` require `vars.CI_ENABLED == 'true'` for most jobs; several `ci.yml` jobs also exclude scheduled runs or fork pull requests, and `boot-gate` additionally requires `vars.BOOT_GATE == 'true'` and has `continue-on-error: true`.
- `.github/workflows/muse-review.yml` keeps top-level permissions read-only and grants `contents: write`, `checks: write`, and `pull-requests: write` only at job level; both code checkouts set `persist-credentials: false`, and reviewer artifacts are appended to `.git/info/exclude`.
- `.github/workflows/openwiki.yml` gives `build` only `contents: read` and runs it only when `github.ref == 'refs/heads/main'`; `publish` has `contents: write`, performs no checkout step, and runs only when `publishable` is `true`. The `build` step sets `publishable=true` only for generator exit status 0 or 1.
- `.github/actions/scratch-postgres/action.yml` starts PostgreSQL with `listen_addresses=127.0.0.1`, a socket directory under `RUNNER_TEMP/scratch-pg`, and a port obtained by binding port 0; it removes any existing `$RUNNER_TEMP/scratch-pg` before `initdb`.

## Connections

- Jobs run on `${{ vars.CI_RUNNER || 'ubuntu-latest' }}` in most workflows, `${{ vars.CI_REVIEW_RUNNER || 'ubuntu-24.04' }}` in `.github/workflows/muse-review.yml`, and `${{ vars.CI_REVIEW_RUNNER || 'ubuntu-latest' }}` in `.github/workflows/openwiki.yml`; `.github/workflows/binaries.yml` uses `ubuntu-latest` directly.
- `.github/actions/scratch-postgres/action.yml` depends on PostgreSQL binaries under `/usr/lib/postgresql/*/bin` or `apt-get` packages `postgresql-16`, `postgresql-17`, or `postgresql`, plus `postgresql-$major-pgvector`, and uses `python3` to allocate a port.
- `.github/workflows/ci.yml` invokes `bunx tsc`, `bunx biome`, `bun test`, `bun run --cwd infra/spacetime-control-plane verify`, `uv run ... pytest packages/miner/tests packages/dispatcher/tests infra/vps/embed-standby`, `uvx ruff@​0.17.8`, `uvx ... mypy@​1.18.2`, `bun scripts/audit-gate.ts`, `bun run check:phase-close`, and `bun run gate:boot`.
- `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` download a Muse binary from `lookaside.facebook.com`, check the manifest SHA-256 against `MUSE_SHA256`, and verify the downloaded file with `sha256sum -c`. They also depend on secrets including `MUSE_AUTH_JSON`; `.github/workflows/muse-review.yml` additionally uses `MUSE_OAUTH_TOKEN`, `QWEN_AUTH_JSON`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `SUBSTRATE_URL`, `SUBSTRATE_TOKEN`, and `MUSE_PANEL_SECRET`.
- `.github/workflows/muse-review.yml` checks out `swcstudiospace/ultrathink` at `REVIEWER_REF` `aa65293ccc1069cd371b7158a594ee31d0d3ed46`; `.github/workflows/openwiki.yml` fetches `swcstudiospace/ultrathink` commit `cadc01fe66a4639ad4e84a52a565c769e1e61757` and runs its `src/wiki/cli.ts`.

## Review notes

- Check that version and checksum pins change together: uv 0.13.4, gitleaks 8.30.1, Bun 1.4.0, and the duplicated Muse `MUSE_VERSION`/`MUSE_SHA256` pair in `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`.
- Check any permission widening, especially job-level writes in `.github/workflows/muse-review.yml`, `issues: write` in `.github/workflows/hindsight-lag.yml`, and `contents: write` confined to `publish` in `.github/workflows/openwiki.yml`.
- Check fork-pull-request conditions, `CI_ENABLED`/`BOOT_GATE` gates, concurrency groups, and `cancel-in-progress` values before changing triggers.
- Check that new files created in the PR checkout during `.github/workflows/muse-review.yml` are added to the `.git/info/exclude` step if the driver could sweep them into fix commits, and that the empty `bunfig.toml`, `--env-file=/dev/null`, and `--tsconfig-override` flags remain on the driver invocation.
- Check changes to `.github/actions/scratch-postgres/action.yml` for the `initdb`/`pg_ctl`/`pg_isready`/`createdb` availability loop, the pgvector install keyed to the detected major version, and the `always()` stop call in `.github/workflows/ci.yml`.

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
