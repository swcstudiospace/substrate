<!-- openwiki:v1 {"module":".github","sourcesHash":"0c023319373f6d4d528fe0169fe3f990666aced1b6e05c0ab93bfbadd51af3c7","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the repository's GitHub Actions automation, including reusable composite actions, CI and release workflows, automated review and wiki generation, and dependency-update configuration.

### Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It downloads uv 0.13.4, verifies its SHA-256 with `sha256sum -c`, extracts it into `$RUNNER_TEMP`, appends `$RUNNER_TEMP` to `$GITHUB_PATH`, and runs `uv --version`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (`start` by default) and `database` (`substrate_test` by default). On `start` it appends the selected PostgreSQL bin directory to `$GITHUB_PATH`, creates `$DATABASE`, and writes `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV`. On `stop` it invokes `pg_ctl stop` only when `$RUNNER_TEMP/scratch-pg/data/postmaster.pid` exists.
- `.github/workflows/ci.yml` triggers on pull requests, pushes to `main`, a weekly Monday schedule, and `workflow_dispatch`, with jobs `python-quality`, `secret-scan`, `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/bazel.yml` triggers on pull requests, pushes to `main`, and `workflow_dispatch`, with one `bazel` job.
- `.github/workflows/binaries.yml` is `workflow_dispatch`-only, with one `build` job uploading `dist/bin` as artifact `substrate-binaries`.
- `.github/workflows/hindsight-lag.yml` triggers weekly and on dispatch, with jobs `lag` and `report-failure`.
- `.github/workflows/muse-review.yml` triggers on pull-request `opened`, `synchronize`, and `reopened`, plus dispatch inputs `pr_number`, `head_ref`, `head_sha`, and `head_author`; it outputs resolved PR coordinates from step `pr`.
- `.github/workflows/openwiki.yml` triggers on pushes to `main` and dispatch input `max_pages` (default `"30"`), with jobs `build` (output `publishable`) and `publish`.
- `.github/dependabot.yml` declares weekly updates for `github-actions`, `bun`, `pip` in `/packages/miner` and `/packages/dispatcher`, and `cargo` in `/tools/expander-ledger-proof`, each with `open-pull-requests-limit: 3` and a `minor-and-patch` group.

### Contracts

- Most shell steps run `set -euo pipefail`; checksum mismatches in `.github/actions/install-uv/action.yml`, `.github/workflows/ci.yml` (gitleaks), `.github/workflows/muse-review.yml`, and `.github/workflows/openwiki.yml` (Muse binary) abort via `sha256sum -c` or explicit exit.
- `.github/workflows/bazel.yml` exits 1 if `git ls-files` contains `user.bazelrc` in any case or any tracked entry with mode `120000`; it also exits 1 if `bazel mod deps --lockfile_mode=update` changes `MODULE.bazel.lock`.
- `.github/workflows/ci.yml` gates jobs on `vars.CI_ENABLED == 'true'`; several jobs additionally exclude `schedule` events and require same-repository pull requests. `boot-gate` also requires `vars.BOOT_GATE == 'true'` and sets `continue-on-error: true`.
- `.github/workflows/binaries.yml` runs only when `vars.CI_ENABLED == 'true'`, uses `bun install --frozen-lockfile`, and fails artifact upload with `if-no-files-found: error`.
- `.github/workflows/muse-review.yml` sets top-level `contents: read`, `checks: read`, `pull-requests: read`; the `muse-review` job widens its own permissions to `contents: write`, `checks: write`, `pull-requests: write`. It exits 1 when PR coordinates remain empty, when the Muse manifest lacks a linux x86 artifact or its SHA-256 differs from `MUSE_SHA256`, and when installed Muse credentials fail the `muse usage` preflight if `MUSE_AUTH_JSON` is present.
- `.github/workflows/openwiki.yml` restricts `build` to `github.ref == 'refs/heads/main'`, fails when `MUSE_AUTH_JSON` is empty, sets output `publishable=true` only for generator exit codes 0 or 1, and gates artifact upload and `publish` on that output.
- `.github/actions/scratch-postgres/action.yml` exits 1 for any `mode` other than `start` or `stop`, when no PostgreSQL binaries are found, or when `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is not on `PATH`.

### Connections

- Workflows consume the local composites `./.github/actions/install-uv` and `./.github/actions/scratch-postgres`, external actions pinned to full SHAs (checkout, setup-bun, cache, upload/download-artifact, setup-python, setup-node, setup-bazel), and runner selection via `vars.CI_RUNNER`, `vars.CI_REVIEW_RUNNER`, or literals including `ubuntu-latest` and `ubuntu-24.04`.
- `.github/workflows/ci.yml` runs `uvx ruff@​0.17.8`, `mypy@​1.18.2`, `bunx tsc --noEmit`, `bunx biome lint`, `bun test`, `bun run --cwd infra/spacetime-control-plane verify`, `pytest` suites, `bun scripts/audit-gate.ts`, `bun run check:phase-close`, and `bun run gate:boot`.
- `.github/workflows/hindsight-lag.yml` runs `bun scripts/hindsight-lag.ts` with `GITHUB_TOKEN`, `--repo`, and `--token-env`.
- `.github/workflows/muse-review.yml` checks out `swcstudiospace/ultrathink` at env `REVIEWER_REF` into `.muse-reviewer`, runs `bun install --frozen-lockfile` there, then runs `./.muse-reviewer/src/ship/muse-ci.ts` with an empty temporary bunfig, `--env-file=/dev/null`, `--no-install`, and a tsconfig override.
- `.github/workflows/openwiki.yml` fetches commit `cadc01fe66a4639ad4e84a52a565c769e1e61757` from `swcstudiospace/ultrathink` into `$RUNNER_TEMP/generator` and runs `src/wiki/cli.ts`.

### Review notes

- Check pinned versions and hashes are updated together: uv 0.13.4 and its SHA-256 in `.github/actions/install-uv/action.yml`; gitleaks 8.30.1 in `.github/workflows/ci.yml`; Bun `1.4.0` across workflows; `MUSE_VERSION`/`MUSE_SHA256` appearing identically in `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`; `REVIEWER_REF` and the generator SHA in `.github/workflows/openwiki.yml`.
- Check permission changes, especially the job-level write grants in `.github/workflows/muse-review.yml`, `issues: write` in `.github/workflows/hindsight-lag.yml`, and `contents: write` confined to `publish` in `.github/workflows/openwiki.yml`.
- Check event guards and concurrency settings, including `cancel-in-progress` values and the same-repository pull-request conditions, before altering triggers.
- Check `persist-credentials: false` on checkouts and any step that materializes secrets into files under `$HOME/.config/muse` or `$HOME/.qwen`.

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
