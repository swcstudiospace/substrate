<!-- openwiki:v1 {"module":".github","sourcesHash":"175d448444afd409d17da07569d6b8cad58a40e03c3a9715b09a6247deec61dd","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the GitHub Actions automation, reusable composite actions, and dependency-update configuration for the repository.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It downloads uv `0.13.4`, verifies its SHA-256, extracts it into `RUNNER_TEMP`, appends that directory to `GITHUB_PATH`, and runs `uv --version`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). In `start` mode it writes `SUBSTRATE_TEST_PG_URL` to `GITHUB_ENV`; in `stop` mode it stops the cluster if `postmaster.pid` exists.
- `.github/workflows/ci.yml` runs on pull requests, pushes to `main`, a weekly schedule, and manual dispatch. Its jobs are `python-quality`, `secret-scan`, `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/bazel.yml` runs on pull requests, pushes to `main`, and manual dispatch, with one `bazel` job.
- `.github/workflows/binaries.yml` is manual-dispatch only, with one `build` job that runs `bun run build:binaries` and uploads `dist/bin`.
- `.github/workflows/hindsight-lag.yml` runs weekly and on manual dispatch, with `lag` and `report-failure` jobs invoking `scripts/hindsight-lag.ts`.
- `.github/workflows/muse-review.yml` runs on pull-request `opened`/`synchronize`/`reopened` and manual dispatch with `pr_number`, `head_ref`, `head_sha`, and `head_author` inputs. It resolves PR coordinates to step outputs, then runs `.muse-reviewer/src/ship/muse-ci.ts`.
- `.github/workflows/openwiki.yml` runs on pushes to `main` and manual dispatch with `max_pages` (default `30`). Its `build` job outputs `publishable`; `publish` consumes that output.
- `.github/dependabot.yml` configures weekly updates for `github-actions`, `bun`, `pip`, and `cargo`, each limited to 3 open pull requests and grouping `minor` and `patch` updates.

Call sites visible here: `.github/workflows/ci.yml` uses `./.github/actions/install-uv` in `python-quality` and `verify`, and `./.github/actions/scratch-postgres` in `verify` for both start and `mode: stop`.

## Contracts

- Most shell steps use `set -euo pipefail`; failures abort the step unless explicitly handled.
- Downloads are verified before use: uv and gitleaks via `sha256sum -c -`, and the Muse binary in `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` via manifest SHA-256 comparison against `MUSE_SHA256` followed by `sha256sum -c`.
- `.github/workflows/ci.yml` jobs require `vars.CI_ENABLED == 'true'`; several exclude `schedule`, and pull-request jobs require the PR head repository to equal the base repository. `.github/workflows/binaries.yml` and `.github/workflows/hindsight-lag.yml` also gate on `CI_ENABLED`; `boot-gate` additionally requires `vars.BOOT_GATE == 'true'` and sets `continue-on-error: true`.
- `.github/workflows/bazel.yml` skips fork pull requests, fails if a tracked `user.bazelrc` exists, fails if any tracked file has git mode `120000`, and fails if `MODULE.bazel.lock` changes after `bazel mod deps --lockfile_mode=update`.
- `.github/actions/scratch-postgres/action.yml` fails on an unknown `mode`, when no PostgreSQL binaries are found, or when `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is not on `PATH`. It binds PostgreSQL to `127.0.0.1`, uses a kernel-assigned port from binding port `0`, and sets `-c fsync=off` and `--auth=trust`.
- `.github/workflows/openwiki.yml` only builds when `github.ref == 'refs/heads/main'`. It sets `publishable=true` only for generator exit codes `0` or `1`, and `publish` runs only when that output is `true`. Its `build` job has `contents: read`; `publish` has `contents: write` and contains no checkout step.
- `.github/workflows/muse-review.yml` declares read permissions at the top level and write permissions (`contents`, `checks`, `pull-requests`) only on the `muse-review` job. Checkouts use `persist-credentials: false` where shown in these files.

## Connections

- External binaries and actions: `astral-sh/uv` and `gitleaks/gitleaks` release archives, PostgreSQL binaries under `/usr/lib/postgresql/*/bin` (installed via `apt-get` if absent, plus a `pgvector` package matching the server major version), Bun `1.4.0`, Bazel via `bazel-contrib/setup-bazel`, and third-party actions pinned to commit SHAs.
- Repository code invoked: `scripts/build-binaries.ts` via `bun run build:binaries`, `scripts/audit-gate.ts`, `scripts/hindsight-lag.ts`, `infra/spacetime-control-plane` via its `verify` script, `bun run check:phase-close`, and `bun run gate:boot`.
- External repositories fetched at pinned commits: `swcstudiospace/ultrathink` for the Muse reviewer (`REVIEWER_REF`) and for the OpenWiki generator, and the Muse binary manifest and artifact from `lookaside.facebook.com`.
- Runtime state and secrets: `RUNNER_TEMP`, `GITHUB_PATH`, `GITHUB_ENV`, `GITHUB_OUTPUT`, repository variables `CI_ENABLED`, `CI_RUNNER`, `CI_REVIEW_RUNNER`, `BOOT_GATE`, and secrets including `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `SUBSTRATE_URL`, and `SUBSTRATE_TOKEN`.

## Review notes

- Check paired pin updates: uv version with its SHA-256, Muse `MUSE_VERSION` with `MUSE_SHA256` in both workflows that install it, the OpenWiki generator SHA in the header and clone step, and `REVIEWER_REF` as a full commit SHA.
- Check any change to `permissions`, especially widening beyond the job-scoped grants in `.github/workflows/muse-review.yml` or moving write access into the `.github/workflows/openwiki.yml` `build` job.
- Check fork and gating conditions when editing triggers or `if:` expressions, and concurrency settings where cancellation behaviour differs (`cancel-in-progress: false` in `muse-review`, `hindsight-lag`, and `openwiki`).
- In `.github/workflows/muse-review.yml`, check the `.git/info/exclude` list and the Bun invocation flags (`--config`, `--env-file=/dev/null`, `--tsconfig-override`) together, since both affect what the driver reads from the PR tree.
- In `.github/actions/scratch-postgres/action.yml`, check the install fallback order (`postgresql-16`, then `postgresql-17`, then `postgresql`), the `pgvector` install keyed to the detected major version, and that `stop` remains conditional on `postmaster.pid`.
- In `.github/workflows/ci.yml`, check that the scratch Postgres stop step retains `if: always()` and that `fetch-depth: 0` remains where history-dependent steps run.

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
