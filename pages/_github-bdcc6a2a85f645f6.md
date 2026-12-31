<!-- openwiki:v1 {"module":".github","sourcesHash":"20ef108ad44925293d27fd78b3dc1c9e2ccc1c16283cf9735c885bda06981721","sourceSha":"aa7cdf46d9f9d1ea80bc7da925112340bd9d6d54","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory defines the repository's GitHub-hosted automation, including continuous integration, scheduled watchers, code review, wiki publication, binary builds, and dependency updates.

Interface

- `.github/actions/install-uv/action.yml` exports a composite action with no inputs. It is invoked as `./.github/actions/install-uv` by the `python-quality` and `verify` jobs in `.github/workflows/ci.yml`.
- `.github/actions/scratch-postgres/action.yml` exports a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). `.github/workflows/ci.yml` invokes it with no inputs to start Postgres in `verify` and with `mode: stop` in an `always()` step.
- `.github/workflows/ci.yml` defines jobs `python-quality`, `secret-scan`, `verify`, `dependency-audit`, `boot-gate`, and `live-stores`, triggered by pull requests, pushes to `main`, a Monday 03:17 UTC schedule, and manual dispatch.
- `.github/workflows/bazel.yml` defines job `bazel` on pull requests, pushes to `main`, and manual dispatch. `.github/workflows/binaries.yml` defines manual-only job `build`.
- `.github/workflows/hindsight-lag.yml` defines `lag` and `report-failure` on a Monday 04:43 UTC schedule and manual dispatch. `.github/workflows/muse-review.yml` defines `muse-review` on pull-request `opened`/`synchronize`/`reopened` and manual dispatch with inputs `pr_number`, `head_ref`, `head_sha`, and `head_author`.
- `.github/workflows/openwiki.yml` defines `build` and `publish` on pushes to `main` and manual dispatch with input `max_pages` (default `30`).
- `.github/dependabot.yml` configures weekly updates with `open-pull-requests-limit: 3` for `github-actions` in `/`, `bun` in `/`, and `pip` in `/packages/miner` and `/packages/dispatcher`, each grouping `minor` and `patch` updates.

Contracts

- `.github/workflows/ci.yml`, `.github/workflows/binaries.yml`, and `.github/workflows/hindsight-lag.yml` gate jobs on `vars.CI_ENABLED == 'true'`; `boot-gate` additionally requires `vars.BOOT_GATE == 'true'`. Most pull-request jobs require `github.event.pull_request.head.repo.full_name == github.repository`. `dependency-audit` excludes pull requests, and several jobs exclude `schedule`.
- `.github/actions/install-uv/action.yml` runs `set -euo pipefail`, downloads uv `0.13.4`, verifies SHA-256 `2b428396f12572d4429cf210ca234dd599a33b3af0958a4d5ed569d63e3f344f` with `sha256sum -c -` before extraction, appends `$RUNNER_TEMP` to `$GITHUB_PATH`, and runs `uv --version`.
- `.github/actions/scratch-postgres/action.yml` exits with an error if no PostgreSQL binaries are found or if `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is not on `PATH`. On `start` it picks a loopback port by binding port `0`, runs `initdb --auth=trust`, starts with `listen_addresses=127.0.0.1` and `fsync=off`, creates the database, and appends `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV`. On `stop` it only calls `pg_ctl stop` when `data/postmaster.pid` exists. Any other `mode` exits `1`.
- `.github/workflows/bazel.yml` fails before Bazel setup if `git ls-files` contains `user.bazelrc` case-insensitively or any tracked entry with mode `120000`. It fails if `bazel mod deps --lockfile_mode=update` leaves `MODULE.bazel.lock` dirty. Its artifact upload uses `if: always()` with `continue-on-error: true`.
- `.github/workflows/ci.yml` has top-level `permissions: contents: read`; `verify` stops Postgres with `if: always()`, and `live-stores` removes its Docker containers with `if: always()`. `boot-gate` sets `continue-on-error: true`. `secret-scan` scans `$BASE_SHA..$HEAD_SHA` when the base commit exists, otherwise the head alone.
- `.github/workflows/muse-review.yml` has read-only top-level permissions and job-level `contents: write`, `checks: write`, and `pull-requests: write` for `muse-review`; its checkout uses `persist-credentials: false`. Its PR-resolution step exits `1` if number, ref, SHA, or author remains empty. Its Muse install step exits `1` if no Linux x86 manifest entry has both a URL and SHA-256, or if that SHA-256 does not equal `MUSE_SHA256`. When `MUSE_AUTH_JSON` is present it writes `$HOME/.config/muse/auth.json` with mode `600` and exits `1` if `muse usage` fails.
- `.github/workflows/openwiki.yml` restricts `build` to `github.ref == 'refs/heads/main'`. `build` outputs `publishable=true` only when the generator status is `0` or `1`, and exits with that status. `publish` requires `needs.build.outputs.publishable == 'true'`, holds `contents: write`, has no checkout step, replaces `index.md` and `pages`, and exits `0` without committing when the staged diff is empty.
- `.github/dependabot.yml` ignores major updates for `typescript` in the `bun` ecosystem and major and minor updates for `@​rivet-dev/agentos`, `@​rivet-dev/agentos-sandbox`, `@​agentos-software/claude-code`, and `sandbox-agent`.

Connections

- Workflows use pinned external actions including `actions/checkout`, `oven-sh/setup-bun` with `bun-version: "1.4.0"`, `bazel-contrib/setup-bazel`, `actions/cache`, `actions/upload-artifact`, and `actions/download-artifact`. `.github/workflows/ci.yml` job `live-stores` uses older pins `actions/checkout@​11bd71901bbe5b1630ceea73d27597364c9af683` and `oven-sh/setup-bun@​735343b667d3e6f658f44d0eca948eb6282f2b76`.
- `.github/workflows/ci.yml` runs `uvx ruff@​0.17.8`, `mypy@​1.18.2`, `bunx tsc --noEmit`, `bunx biome lint`, `bun test`, `bun run --cwd infra/spacetime-control-plane verify`, `bun run --cwd infra/spacetime-live-board verify`, `uv run ... pytest packages/miner/tests packages/dispatcher/tests infra/vps/embed-standby`, `bun run check:phase-close`, `bun scripts/audit-gate.ts`, and `bun run gate:boot`. It also downloads gitleaks `v8.30.1` and verifies SHA-256 `551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb`.
- `.github/workflows/hindsight-lag.yml` runs `bun scripts/hindsight-lag.ts` with `GITHUB_TOKEN` from `secrets.GITHUB_TOKEN`; `report-failure` passes `--report-failure` and a run URL.
- `.github/workflows/muse-review.yml` checks out `swcstudiospace/ultrathink` at `REVIEWER_REF` `19d61698d014b39e33bdbfb082a87d9ecf1f2dde` into `.muse-reviewer` and runs `./.muse-reviewer/src/ship/muse-ci.ts`. It reads variables `CI_REVIEW_RUNNER`, `ULTRATHINK_OPENROUTER_MODEL`, `ULTRATHINK_CLAUDE_REVIEW_MODEL`, and `ULTRATHINK_DEEPSEEK_REVIEW_MODEL`, and secrets including `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, and `OPENROUTER_API_KEY`.
- `.github/workflows/openwiki.yml` fetches `swcstudiospace/ultrathink` commit `cadc01fe66a4639ad4e84a52a565c769e1e61757` and runs `src/wiki/cli.ts` from that checkout. Both it and `.github/workflows/muse-review.yml` install Muse `1.4.18-R8587.1` with `MUSE_SHA256` `57732db89e25a58196c923b3790aa3e2a85b8d1ad5094492384792260e65b538`.
- `.github/actions/scratch-postgres/action.yml` depends on `RUNNER_TEMP`, PostgreSQL binaries under `/usr/lib/postgresql/*/bin`, `python3`, and `apt-get` fallback installs of `postgresql-16`, `postgresql-17`, or `postgresql`, plus `postgresql-$major-pgvector` when the extension control file is absent.

Review notes

- Check any change to `CI_ENABLED`, fork-repository conditions, `schedule` exclusions, or `permissions` against every job, since gates differ per job and `muse-review` and `openwiki` `publish` widen permissions only at job level.
- Check pin updates in pairs: `MUSE_VERSION` and `MUSE_SHA256` appear in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`; `REVIEWER_REF` and the generator commit in `.github/workflows/openwiki.yml` are separate pins.
- Check changes to `SUBSTRATE_TEST_PG_URL`, `SUBSTRATE_TEST_DATABEND_URL`, `SUBSTRATE_TEST_NATS_URL`, input defaults, or action paths, as consumers outside the shown files may depend on those exact names.
- Check new tracked symlinks or a committed `user.bazelrc` before merging, as `.github/workflows/bazel.yml` rejects both.
- Check divergence in runner selection (`vars.CI_RUNNER`, `vars.CI_REVIEW_RUNNER`, hardcoded `ubuntu-latest`, and `ubuntu-24.04` fallback) and in action versions, particularly the older pins in `live-stores`.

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
