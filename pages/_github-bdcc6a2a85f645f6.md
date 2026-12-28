<!-- openwiki:v1 {"module":".github","sourcesHash":"d552bf24c7b8a82ecdc71d00407320fc65af47a008809f1189a292a012831b0c","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory defines the repository's GitHub Actions automation: composite setup actions, CI and release workflows, automated review and wiki publishing, and dependency-update configuration.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It downloads uv 0.13.4 for `x86_64-unknown-linux-gnu`, verifies its SHA-256, extracts it into `$RUNNER_TEMP`, appends that directory to `$GITHUB_PATH`, and runs `uv --version`. `.github/workflows/ci.yml` calls it in `python-quality` and `verify`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). On `start` it appends the PostgreSQL bin directory to `$GITHUB_PATH` and writes `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV`; on `stop` it stops the cluster recorded under `$RUNNER_TEMP/scratch-pg`. `.github/workflows/ci.yml` calls it to start Postgres in `verify` and, with `mode: stop` and `if: always()`, to stop it.
- `.github/workflows/ci.yml` triggers on `pull_request`, `push` to `main`, a Monday `17 3 * * 1` schedule, and `workflow_dispatch`, with jobs `python-quality`, `secret-scan`, `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/bazel.yml` triggers on `pull_request`, `push` to `main`, and `workflow_dispatch`, with one `bazel` job running `bazel build //... --config=ci` and `bazel test //... --config=ci --local_test_jobs=3 --test_env=PATH`.
- `.github/workflows/binaries.yml` triggers only on `workflow_dispatch`, runs `bun run build:binaries`, and uploads `dist/bin` as artifact `substrate-binaries`.
- `.github/workflows/hindsight-lag.yml` triggers on a Monday `43 4 * * 1` schedule and `workflow_dispatch`, with jobs `lag` and `report-failure` invoking `scripts/hindsight-lag.ts`.
- `.github/workflows/muse-review.yml` triggers on `pull_request` types `opened`, `synchronize`, `reopened`, and on `workflow_dispatch` with inputs `pr_number` (required), `head_ref`, `head_sha`, and `head_author`. Its `muse-review` job outputs resolved PR coordinates from step `pr` and runs `.muse-reviewer/src/ship/muse-ci.ts` from a second checkout.
- `.github/workflows/openwiki.yml` triggers on `push` to `main` and `workflow_dispatch` with input `max_pages` (default `"30"`). Its `build` job outputs `publishable`; `publish` needs `build` and consumes artifact `openwiki`.
- `.github/dependabot.yml` is version 2 configuration with weekly updates, `open-pull-requests-limit: 3`, and a `minor-and-patch` group for `github-actions` at `/`, `bun` at `/`, `pip` at `/packages/miner` and `/packages/dispatcher`, and `cargo` at `/tools/expander-ledger-proof`.

## Contracts

- Every workflow shown sets top-level `permissions: contents: read`, with `.github/workflows/muse-review.yml` also granting top-level `checks: read` and `pull-requests: read`; writes are granted only in specific jobs: `muse-review`, `publish` in `.github/workflows/openwiki.yml`, and `lag`/`report-failure` (`issues: write`) in `.github/workflows/hindsight-lag.yml`.
- Jobs in `.github/workflows/ci.yml`, `.github/workflows/binaries.yml`, and `.github/workflows/hindsight-lag.yml` require `vars.CI_ENABLED == 'true'`; `boot-gate` additionally requires `vars.BOOT_GATE == 'true'`. Pull-request jobs in `.github/workflows/ci.yml`, `.github/workflows/bazel.yml`, and `.github/workflows/muse-review.yml` require `github.event.pull_request.head.repo.full_name == github.repository`.
- Downloads are checked before use: `install-uv` and the `gitleaks` step in `ci.yml` pipe a pinned hash to `sha256sum -c -`, and the Muse binary steps in `muse-review.yml` and `openwiki.yml` exit 1 if the manifest SHA-256 differs from `MUSE_SHA256`, then re-verify the downloaded file with `sha256sum -c`.
- `.github/workflows/bazel.yml` exits 1 if `git ls-files` contains `user.bazelrc` case-insensitively, if any tracked entry has mode `120000`, or if `MODULE.bazel.lock` is dirty after `bazel mod deps --lockfile_mode=update`. Its lockfile upload uses `if: always()` and `continue-on-error: true`.
- The scratch-Postgres `start` path exits 1 when no `initdb` is found under `/usr/lib/postgresql/*/bin` after install attempts, or when `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is missing from `PATH`. It binds a Python socket to `127.0.0.1` port 0 to pick the port, runs `initdb` with `--auth=trust`, starts with `listen_addresses=127.0.0.1` and `fsync=off`, and waits via `pg_ctl -w -t 60` and `pg_isready -t 30`. `stop` only calls `pg_ctl stop` when `$dir/data/postmaster.pid` exists. Any other `mode` exits 1.
- `.github/workflows/muse-review.yml` resolves PR number, ref, SHA, and author from event fields, dispatch inputs, or `gh pr view`, and exits 1 if any remains empty or `gh` fails. Its concurrency group sets `cancel-in-progress: false`, as does `.github/workflows/openwiki.yml`; `ci.yml`, `bazel.yml` set it to `true`.
- `.github/workflows/openwiki.yml` sets output `publishable=true` only when the wiki CLI exit status is 0 or 1, uploads the artifact only when that output is `true`, and `publish` replaces `index.md` and `pages` wholesale before committing, exiting 0 without a commit when `git diff --cached --quiet` succeeds.

## Connections

- The actions depend on `$RUNNER_TEMP`, `$GITHUB_PATH`, `$GITHUB_ENV`, `$GITHUB_OUTPUT`, and, in `muse-review.yml`, `$GITHUB_WORKSPACE` and `$HOME/.config/muse` / `$HOME/.qwen`.
- External downloads come from `github.com/astral-sh/uv`, `github.com/gitleaks/gitleaks`, `lookaside.facebook.com`, `omp.sh`, and `npm` (`@​qwen-code/qwen-code@​0.28.6`); setup steps pin Bun `1.4.0`, Python `3.10`, and Node `22.x`. Third-party actions are referenced by full commit SHA, for example `actions/checkout@​3d3c42e5aac5ba805825da76410c181273ba90b1` and `oven-sh/setup-bun@​735343b667d3e6f658f44d0eca948eb6282f2b76`, while `ci.yml` and `hindsight-lag.yml` use `actions/checkout@​11bd71901bbe5b1630ceea73d27597364c9af683`.
- Repository scripts invoked include `scripts/hindsight-lag.ts`, `scripts/audit-gate.ts`, `bun run verify`-adjacent commands (`bunx tsc --noEmit`, `bunx biome lint`, `bun test`, `bun run check:phase-close`, `bun run gate:boot`), `infra/spacetime-control-plane` via `bun run --cwd`, and Python paths `packages/miner`, `packages/dispatcher`, `infra/vps/embed-standby`.
- `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` fetch `swcstudiospace/ultrathink` at pinned refs `REVIEWER_REF: "4a62074d14a5822a172cb0db327a977a82c6218f"` and commit `cadc01fe66a4639ad4e84a52a565c769e1e61757` respectively. Runner selection uses `vars.CI_RUNNER`, `vars.CI_REVIEW_RUNNER`, and `vars.CI_ENABLED`; secrets referenced include `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, `MUSE_BOT_APP_ID`, `MUSE_BOT_PRIVATE_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `SUBSTRATE_URL`, `SUBSTRATE_TOKEN`, and `MUSE_PANEL_SECRET`.

## Review notes

- Check any change to pinned versions and hashes as a set: uv `0.13.4` with its SHA-256, gitleaks `v8.30.1` with its SHA-256, Muse `1.4.18-R8587.1` with `MUSE_SHA256` (duplicated in `muse-review.yml` and `openwiki.yml`), Bun `1.4.0`, Qwen `0.28.6`, Omp `v19.4.11`, and the two `ultrathink` refs.
- Check permission, trigger, and `if:` changes closely, especially removal of the `CI_ENABLED`, `BOOT_GATE`, fork-repository, or `github.ref == 'refs/heads/main'` guards, and any broadening of job-level `contents: write`, `checks: write`, `pull-requests: write`, or `issues: write`.
- In `muse-review.yml`, verify the `.git/info/exclude` additions, the empty `bunfig.toml` / `--env-file=/dev/null` / `--no-install` / `--tsconfig-override` flags, and `persist-credentials: false` on checkouts of PR-controlled refs, since the driver runs with the listed secrets in its environment.
- In `scratch-postgres`, verify changes to port selection, `listen_addresses`, auth mode, the `SUBSTRATE_TEST_PG_URL` format, the `vector.control` install check, and the `postmaster.pid` guard, since `ci.yml` depends on that variable and on the `always()` stop step.
- In `openwiki.yml`, verify the split between the read-only `build` job and the write-only `publish` job (no checkout in `publish`), the `publishable` gating, and the credential removal step with `if: always()`.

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
