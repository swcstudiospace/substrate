<!-- openwiki:v1 {"module":".github","sourcesHash":"24cd034248d477a4ecd9cfe03c85623c9bdb7f4d3fd7840b6cedcbd1880a0373","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the GitHub Actions automation for building, testing, reviewing, and publishing this repository.

## Interface

- `.github/actions/install-uv/action.yml`: composite action with no inputs; adds a pinned `uv` binary to `PATH`. Called by the `verify` job in `.github/workflows/ci.yml`.
- `.github/actions/scratch-postgres/action.yml`: composite action with inputs `mode` (`start` default, or `stop`) and `database` (default `substrate_test`); on `start` it writes `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV`. Called twice by `.github/workflows/ci.yml`.
- `.github/workflows/bazel.yml`: triggered by `pull_request`, `push` to `main`, and `workflow_dispatch`; one `bazel` job.
- `.github/workflows/binaries.yml`: `workflow_dispatch` only; one `build` job uploading `dist/bin` as artifact `substrate-binaries`.
- `.github/workflows/ci.yml`: triggered by `pull_request`, `push` to `main`, weekly `schedule`, and `workflow_dispatch`; jobs `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/hindsight-lag.yml`: weekly `schedule` and `workflow_dispatch`; jobs `lag` and `report-failure` (the latter `needs: lag`).
- `.github/workflows/muse-review.yml`: `pull_request` (`opened`, `synchronize`, `reopened`) and `workflow_dispatch` with inputs `pr_number` (required), `head_ref`, `head_sha`, `head_author`; one `muse-review` job outputting resolved PR coordinates from its `pr` step.
- `.github/workflows/openwiki.yml`: `push` to `main` and `workflow_dispatch` with input `max_pages` (default `"30"`); jobs `build` (output `publishable`) and `publish` (`needs: build`).

## Contracts

- All bash steps shown use `set -euo pipefail` except the wiki page-writing step in `.github/workflows/openwiki.yml`, which uses `set -uo pipefail` and captures the generator exit status explicitly.
- `.github/actions/install-uv/action.yml` downloads uv `0.13.4` and runs `sha256sum -c -` against a hard-coded hash before extracting; it appends `$RUNNER_TEMP` to `$GITHUB_PATH` and runs `uv --version`.
- `.github/actions/scratch-postgres/action.yml` exits 1 on an unknown `mode`, when no `initdb` is found under `/usr/lib/postgresql/*/bin` after install attempts, or when `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is not on `PATH`. In `stop` mode it only invokes `pg_ctl stop` when `$RUNNER_TEMP/scratch-pg/data/postmaster.pid` exists. In `start` mode it removes any prior `$RUNNER_TEMP/scratch-pg`, picks a port by binding `127.0.0.1:0` via `python3`, starts the server with `listen_addresses=127.0.0.1`, and creates the requested database.
- `.github/workflows/bazel.yml` fails before Bazel runs if `git ls-files` shows a tracked `user.bazelrc` (case-insensitive) or any tracked symlink (mode `120000`), and fails if `bazel mod deps --lockfile_mode=update` leaves `MODULE.bazel.lock` dirty. Its artifact upload step is `if: always()` with `continue-on-error: true`.
- `.github/workflows/ci.yml` gates every job on `vars.CI_ENABLED == 'true'`; `verify` and `boot-gate` also exclude fork pull requests, `dependency-audit` excludes pull requests entirely, and `boot-gate` additionally requires `vars.BOOT_GATE == 'true'` and sets `continue-on-error: true`. `verify` stops Postgres in an `if: always()` step.
- `.github/workflows/muse-review.yml` exits 1 if PR number, ref, SHA, or author cannot be resolved, if the downloaded Muse manifest has no Linux x86 artifact with URL and SHA-256, or if that SHA-256 differs from the pinned `MUSE_SHA256`; it also re-verifies the download with `sha256sum -c`. Top-level permissions are read-only; the job grants `contents: write`, `checks: write`, and `pull-requests: write`.
- `.github/workflows/openwiki.yml` restricts `build` to `refs/heads/main`, sets `publishable=true` only when the generator exits 0 or 1, removes the Muse credentials file in an `if: always()` step, and runs `publish` only when `publishable` is true. `publish` declares `contents: write` and contains no checkout step.

## Connections

- External actions pinned by SHA in most workflows: `actions/checkout`, `oven-sh/setup-bun` (Bun `1.4.0`), `bazel-contrib/setup-bazel`, `actions/cache`, `actions/upload-artifact`, `actions/download-artifact`, `actions/setup-python`, `actions/setup-node`.
- `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` both download the Muse binary version `1.4.18-R8587.1` from a lookaside manifest URL and verify it against the same pinned SHA-256.
- `.github/workflows/muse-review.yml` checks out `swcstudiospace/ultrathink` at the pinned `REVIEWER_REF` commit into `.muse-reviewer` and runs its `src/ship/muse-ci.ts`; `.github/workflows/openwiki.yml` fetches the same repository at a pinned commit into `$RUNNER_TEMP/generator` and runs its `src/wiki/cli.ts`.
- `.github/workflows/hindsight-lag.yml` runs `scripts/hindsight-lag.ts`, passing `GITHUB_TOKEN` via `--token-env`; both its jobs declare `issues: write`.

## Review notes

- Check any change to pinned versions, SHAs, or action refs across all files that duplicate them, especially the Muse version/hash pair shared by `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`.
- Check `if:` conditions and `permissions:` blocks for widened triggers, fork access, or write grants, particularly in `.github/workflows/ci.yml`, `.github/workflows/muse-review.yml`, and the `publish` job of `.github/workflows/openwiki.yml`.
- Check that checksum verification still runs before execution in `.github/actions/install-uv/action.yml` and both Muse install steps, and that credentials files are written with restrictive modes (`chmod 600`, `umask 077`) and not echoed.
- Check cleanup paths: the `stop` invocation in `.github/workflows/ci.yml` and the credential-removal step in `.github/workflows/openwiki.yml` must remain reachable on failure.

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
