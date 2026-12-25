<!-- openwiki:v1 {"module":".github","sourcesHash":"c073fccdb63ccb21734e4700cc433221575ffaab1eb0a50a88c603e7a62886e3","sourceSha":"48a4d37242f51d3edd1c2ebfc40210019df2d4ac","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory contains the repository's GitHub Actions automation: two local composite actions and six workflows that verify, build, audit, review, and publish generated documentation.

## Interface (exported names and what calls them)

- `.github/actions/install-uv/action.yml` takes no inputs. It downloads uv `0.13.4` for `x86_64-unknown-linux-gnu`, verifies its SHA-256, extracts it into `RUNNER_TEMP`, appends that directory to `GITHUB_PATH`, and runs `uv --version`. The `verify` job in `.github/workflows/ci.yml` calls it before its Python suites.
- `.github/actions/scratch-postgres/action.yml` takes `mode` (`start` by default, or `stop`) and `database` (default `substrate_test`). On `start` it writes `SUBSTRATE_TEST_PG_URL` to `GITHUB_ENV`; on `stop` it stops the cluster recorded under `$RUNNER_TEMP/scratch-pg`. Only `.github/workflows/ci.yml` calls it, once to start and once with `mode: stop` under `if: always()`.
- `.github/workflows/ci.yml` (`CI`) runs on pull requests, pushes to `main`, a weekly schedule, and dispatch. Its jobs are `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/bazel.yml` (`Bazel`) runs on pull requests, pushes to `main`, and dispatch, with one `bazel` job running `bazel build //...` and `bazel test //...`.
- `.github/workflows/binaries.yml` (`Binaries`) is dispatch-only, with one `build` job that runs `bun run build:binaries` and uploads `dist/bin`.
- `.github/workflows/hindsight-lag.yml` (`Hindsight lag`) runs weekly and on dispatch, with a `lag` job and a `report-failure` job that needs it.
- `.github/workflows/muse-review.yml` (`Muse Review`) runs on pull-request `opened`/`synchronize`/`reopened` and on dispatch with `pr_number` plus optional `head_ref`, `head_sha`, and `head_author` inputs, resolved into step outputs by its first step.
- `.github/workflows/openwiki.yml` (`OpenWiki`) runs on pushes to `main` and on dispatch with a `max_pages` input (default `"30"`). Its `build` job exposes a `publishable` output consumed by the `publish` job.

## Contracts (invariants and failure behaviour the code enforces)

- Most shell steps run under `set -euo pipefail`, and explicit checks call `exit 1`: `.github/actions/install-uv/action.yml` fails if `sha256sum -c -` rejects the tarball; `.github/actions/scratch-postgres/action.yml` fails when no PostgreSQL binaries or required tools are found and when `mode` is neither `start` nor `stop`, while `stop` only echoes a message when no `postmaster.pid` exists.
- Version and source pins are literal in the files: Bun `1.4.0` in every workflow that installs it, uv `0.13.4` with a fixed hash, `REVIEWER_REF` as a 40-hex commit in `.github/workflows/muse-review.yml`, a pinned generator commit in `.github/workflows/openwiki.yml`, and a Muse version plus `MUSE_SHA256` in both of those workflows, checked against the downloaded manifest and the artifact before installation.
- `.github/workflows/bazel.yml` fails before Bazel starts if `git ls-files` shows a tracked `user.bazelrc` (case-insensitive) or any tracked symlink, and fails if `bazel mod deps --lockfile_mode=update` leaves `MODULE.bazel.lock` dirty.
- Jobs are gated by repository variables and event conditions in the YAML: `vars.CI_ENABLED == 'true'` gates all of `.github/workflows/binaries.yml` and `.github/workflows/hindsight-lag.yml` and each `.github/workflows/ci.yml` job, `vars.BOOT_GATE == 'true'` additionally gates `boot-gate`, and pull-request jobs in `ci.yml`, `bazel.yml`, and `muse-review.yml` require the PR head repository to equal this repository. Top-level `permissions` are `contents: read` in every workflow shown; write grants appear only at job level in `.github/workflows/muse-review.yml` (`contents`, `checks`, `pull-requests`) and in the `publish` job of `.github/workflows/openwiki.yml` (`contents: write`), and issue writes in `.github/workflows/hindsight-lag.yml`.
- `.github/workflows/openwiki.yml` sets `publishable=true` only for generator exit codes 0 or 1, uploads the artifact only when that output is true, and the `publish` job replaces `index.md` and `pages/` wholesale before committing, exiting without a commit when the staged diff is empty.

## Connections (what it depends on)

- External actions pinned by SHA or tag: `actions/checkout`, `actions/cache`, `actions/upload-artifact`, `actions/download-artifact`, `bazel-contrib/setup-bazel`, `oven-sh/setup-bun`, `actions/setup-python`, and `actions/setup-node`.
- External downloads: the uv release tarball from `github.com/astral-sh/uv`, the Muse binary manifest and artifact from `lookaside.facebook.com`, `@​qwen-code/qwen-code` via npm, and the installer from `omp.sh`. `.github/actions/scratch-postgres/action.yml` depends on PostgreSQL binaries under `/usr/lib/postgresql/*/bin` (installing `postgresql-16`, `postgresql-17`, or `postgresql`, plus a matching `postgresql-$major-pgvector` package via `apt-get` when needed) and on `python3` to pick a port.
- In-repository entry points invoked by name: `bun run verify`-adjacent commands in `ci.yml` (`bunx tsc`, `bunx biome`, `bun test`, `bun run check:phase-close`, and the `infra/spacetime-control-plane` verify script), `scripts/audit-gate.ts`, `scripts/hindsight-lag.ts`, `bun run gate:boot`, `bun run build:binaries`, and the reviewer driver `.muse-reviewer/src/ship/muse-ci.ts` from a second checkout of `swcstudiospace/ultrathink`.
- Configuration read from the Actions environment: variables `CI_ENABLED`, `CI_RUNNER`, `CI_REVIEW_RUNNER`, `BOOT_GATE`, `ULTRATHINK_OPENROUTER_MODEL`, `ULTRATHINK_CLAUDE_REVIEW_MODEL`, and `ULTRATHINK_DEEPSEEK_REVIEW_MODEL`; secrets `GITHUB_TOKEN`, `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `MUSE_BOT_APP_ID`, `MUSE_BOT_PRIVATE_KEY`, `QWEN_AUTH_JSON`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `SUBSTRATE_URL`, `SUBSTRATE_TOKEN`, and `MUSE_PANEL_SECRET`.

## Review notes (what to check when it changes)

- Check pin consistency across files: the Muse `MUSE_VERSION`/`MUSE_SHA256` pair appears in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, and the OpenWiki generator SHA appears in both that workflow's header and its clone step.
- Check any change to `permissions`, to the `CI_ENABLED`/`BOOT_GATE`/fork-repository conditions, or to `persist-credentials: false` on checkouts, since those are the only access controls expressed in these files.
- In `.github/actions/scratch-postgres/action.yml`, check the port selection (a socket bound to port 0, read back, then closed before `pg_ctl` starts), the loop that overwrites `pg_bin` for each matching directory, and that `start` appends the binary directory to `GITHUB_PATH` before the tool checks.
- In `.github/workflows/muse-review.yml`, check the `.git/info/exclude` additions against anything new written into the workspace, and the empty `bunfig.toml`, `--env-file=/dev/null`, and `--tsconfig-override` flags on the driver invocation.
- Check concurrency blocks when editing triggers: `ci.yml`, `bazel.yml`, and `muse-review.yml` cancel in-progress runs, while `hindsight-lag.yml` and `openwiki.yml` set `cancel-in-progress: false`.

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
