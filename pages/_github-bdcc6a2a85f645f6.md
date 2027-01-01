<!-- openwiki:v1 {"module":".github","sourcesHash":"c2e1940129e920511275dc290da35f920a19601fdec8cbe1c6a9520fa16355b8","sourceSha":"ba3e342a3a59414418d753e924879b6963a36a3d","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory defines the repository's GitHub Actions automation for verification, scheduled checks, binary builds, pull-request review, wiki publishing, and dependency updates.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It downloads `uv` 0.13.4 into `RUNNER_TEMP`, verifies its SHA-256 with `sha256sum -c -`, extracts it, appends `RUNNER_TEMP` to `GITHUB_PATH`, and runs `uv --version`. `.github/workflows/ci.yml` calls it in the `python-quality` and `verify` jobs.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). On `start` it writes the PostgreSQL binary directory to `GITHUB_PATH` and `SUBSTRATE_TEST_PG_URL` to `GITHUB_ENV`; `.github/workflows/ci.yml` calls it at the start of `verify` and again with `mode: stop` under `if: always()`.
- `.github/workflows/bazel.yml` runs on pull requests, pushes to `main`, and `workflow_dispatch`. `.github/workflows/binaries.yml` runs only on `workflow_dispatch`. `.github/workflows/ci.yml` runs on pull requests, pushes to `main`, a weekly Monday schedule, and `workflow_dispatch`. `.github/workflows/hindsight-lag.yml` runs on a weekly Monday schedule and `workflow_dispatch`. `.github/workflows/muse-review.yml` runs on pull-request `opened`, `synchronize`, and `reopened` events, and on `workflow_dispatch` with a required `pr_number` input and optional `head_ref`, `head_sha`, and `head_author` inputs. `.github/workflows/openwiki.yml` runs on pushes to `main` and `workflow_dispatch` with `max_pages` defaulting to `30`.
- `.github/dependabot.yml` configures weekly updates for `github-actions`, `bun`, and `pip` in `/packages/miner` and `/packages/dispatcher`, each with `open-pull-requests-limit: 3` and a `minor-and-patch` group.

## Contracts

- Most inline shell steps run with `set -euo pipefail`, so an unset variable or failing command in a pipeline aborts the step. Checksum steps in `.github/actions/install-uv/action.yml`, the `secret-scan` job of `.github/workflows/ci.yml`, and the Bun and Muse installs in `.github/workflows/muse-review.yml` rely on `sha256sum -c -` to fail the step on mismatch.
- `.github/actions/scratch-postgres/action.yml` exits 1 when no `initdb` is found under `/usr/lib/postgresql/*/bin` after its install attempts, when any of `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is missing from `PATH`, or when `mode` is neither `start` nor `stop`. Its `stop` branch runs `pg_ctl stop` only when `$RUNNER_TEMP/scratch-pg/data/postmaster.pid` exists. On `start` it removes any existing cluster directory, obtains a port by binding `127.0.0.1:0`, starts the server with `listen_addresses=127.0.0.1` and `fsync=off`, and creates the requested database.
- Several jobs in `.github/workflows/ci.yml`, `.github/workflows/binaries.yml`, and `.github/workflows/hindsight-lag.yml` are skipped unless `vars.CI_ENABLED` is `true`; `.github/workflows/ci.yml` and `.github/workflows/bazel.yml` additionally exclude pull requests whose head repository differs from the base repository for most jobs. `.github/workflows/bazel.yml` fails before building if a tracked `user.bazelrc` (case-insensitive) or any tracked symlink (mode `120000`) exists, and fails if `MODULE.bazel.lock` changes after `bazel mod deps --lockfile_mode=update`.
- `.github/workflows/muse-review.yml` resolves missing pull-request coordinates through `gh pr view` and exits 1 if number, ref, SHA, or author remain empty. Its root-owned Bun install exits if `/usr/local/lib/muse-review/bun` already exists, and its Muse install exits 1 when the manifest contains no Linux x86 artifact with a URL and SHA-256 or when that SHA-256 differs from the pinned `MUSE_SHA256`. In `.github/workflows/openwiki.yml`, the `build` job sets `publishable=true` only when the generator exits with status 0 or 1, and `publish` runs only when that output is `true`.

## Connections

- Workflows consume pinned third-party actions including `actions/checkout`, `oven-sh/setup-bun` with Bun `1.4.0`, `bazel-contrib/setup-bazel`, `actions/cache`, `actions/upload-artifact`, `actions/download-artifact`, `actions/setup-python`, and `actions/setup-node`, plus external downloads for `uv`, `gitleaks`, Bun, Qwen CLI, Omp CLI, and the Muse binary.
- `.github/workflows/ci.yml` invokes `bun install --frozen-lockfile`, `bunx tsc --noEmit`, `bunx biome lint`, `bun test`, the `verify` scripts under `infra/spacetime-control-plane` and `infra/spacetime-live-board`, `uv`-run `pytest` over `packages/miner/tests`, `packages/dispatcher/tests`, and `infra/vps/embed-standby`, `bun scripts/audit-gate.ts`, `bun run gate:boot`, and `bun run check:phase-close`. Its `live-stores` job starts pinned Docker images for Databend and NATS and runs `packages/mcp-server/src/gpc/live.test.ts`.
- `.github/workflows/hindsight-lag.yml` runs `scripts/hindsight-lag.ts`; `.github/workflows/binaries.yml` runs `bun run build:binaries`; `.github/workflows/muse-review.yml` checks out `swcstudiospace/ultrathink` at `REVIEWER_REF` and executes `.muse-reviewer/src/ship/muse-ci.ts`; `.github/workflows/openwiki.yml` fetches a pinned commit of `swcstudiospace/ultrathink` and runs its `src/wiki/cli.ts`.

## Review notes

- Check that version and hash pins changed together: the Muse `MUSE_VERSION`/`MUSE_SHA256` values appear in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, and `REVIEWER_REF` in `.github/workflows/muse-review.yml` is a 40-hex commit.
- Check any change to job-level `permissions`, especially the `contents: write`, `checks: write`, and `pull-requests: write` grants in `.github/workflows/muse-review.yml` and `contents: write` in the `publish` job of `.github/workflows/openwiki.yml`, and to the `if:` conditions gating jobs on `CI_ENABLED`, `BOOT_GATE`, event type, and fork status.
- Check changes to secret consumption in `.github/workflows/muse-review.yml` (for example `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, and the bot and API keys passed to the driver step) and to the `.git/info/exclude` entries that keep `.muse-reviewer/` and `muse-review.json` out of the target tree.
- Check the runner expressions (`vars.CI_RUNNER`, `vars.CI_REVIEW_RUNNER`) and `concurrency` groups, since they differ per workflow: `.github/workflows/bazel.yml` and `.github/workflows/ci.yml` use `cancel-in-progress: true`, while `.github/workflows/muse-review.yml`, `.github/workflows/openwiki.yml`, and `.github/workflows/hindsight-lag.yml` use `false`.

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
