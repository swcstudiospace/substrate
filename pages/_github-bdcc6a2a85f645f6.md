<!-- openwiki:v1 {"module":".github","sourcesHash":"c6e97fbb055e0f0a19b46a5765ba5859d757ea3f602c9cc8c23cb34239cd7a53","sourceSha":"a20810ac2abc4721bb9a1fc55bf84c72b81a6de9","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the repository's GitHub-hosted automation: reusable composite actions, CI and review workflows, and dependency-update configuration.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It is called as `./.github/actions/install-uv` from the `python-quality` and `verify` jobs in `.github/workflows/ci.yml`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). `.github/workflows/ci.yml` calls it with no inputs to start a cluster and with `mode: stop` under `if: always()` to stop it.
- `.github/workflows/bazel.yml` (`bazel` job), `.github/workflows/binaries.yml` (`build`), and `.github/workflows/ci.yml` (jobs `python-quality`, `secret-scan`, `verify`, `dependency-audit`, `boot-gate`, `live-stores`) run on `pull_request`, `push` to `main`, `workflow_dispatch`, and, for `ci.yml`, a weekly `schedule`, subject to per-job `if` conditions.
- `.github/workflows/hindsight-lag.yml` exports jobs `lag` and `report-failure` on a weekly `schedule` and `workflow_dispatch`; `.github/workflows/muse-review.yml` exports job `muse-review` on `pull_request` (`opened`, `synchronize`, `reopened`) and `workflow_dispatch` with inputs `pr_number`, `head_ref`, `head_sha`, `head_author`; `.github/workflows/openwiki.yml` exports jobs `build` and `publish` on `push` to `main` and `workflow_dispatch` with input `max_pages`.
- `.github/dependabot.yml` configures weekly updates for `github-actions`, `bun`, and `pip` (directories `/packages/miner`, `/packages/dispatcher`), each with `open-pull-requests-limit: 3` and a `minor-and-patch` group.

## Contracts

- `.github/actions/install-uv/action.yml` runs with `set -euo pipefail`, downloads a fixed `uv` 0.13.4 tarball URL, verifies it with `sha256sum -c -` against a hardcoded digest, extracts it into `$RUNNER_TEMP`, appends `$RUNNER_TEMP` to `$GITHUB_PATH`, and runs `uv --version`.
- `.github/actions/scratch-postgres/action.yml` in `start` mode searches `/usr/lib/postgresql/*/bin` for `initdb`, falls back to `apt-get install` of `postgresql-16`, `postgresql-17`, or `postgresql`, and exits 1 if no binaries are found or if `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is missing from `PATH`. It removes `$RUNNER_TEMP/scratch-pg`, picks a port by binding `127.0.0.1:0` in Python, runs `initdb` with `--auth=trust`, starts the server with `listen_addresses=127.0.0.1` and `fsync=off`, waits with `pg_isready`, creates the database, and writes `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV`. In `stop` mode it runs `pg_ctl stop` only if `data/postmaster.pid` exists; any other `mode` value exits 1.
- `.github/workflows/bazel.yml` fails before Bazel runs if `git ls-files` contains `user.bazelrc` (case-insensitive) or any entry with mode `120000`, and fails after `bazel mod deps --lockfile_mode=update` if `MODULE.bazel.lock` is dirty. Its final artifact upload uses `if: always()` with `continue-on-error: true`.
- `.github/workflows/ci.yml`, `.github/workflows/bazel.yml`, and `.github/workflows/muse-review.yml` skip fork pull requests via `github.event.pull_request.head.repo.full_name == github.repository`; most `ci.yml` jobs also require `vars.CI_ENABLED == 'true'`. Jobs use `bun install --frozen-lockfile` where dependencies are installed.
- `.github/workflows/muse-review.yml` resolves PR number, ref, SHA, and author from event or dispatch inputs, falling back to `gh pr view`, and exits 1 if any remains empty. It requires the Muse manifest artifact's SHA-256 to equal the pinned `MUSE_SHA256` before downloading, then re-checks with `sha256sum -c`, and exits 1 when a materialised `MUSE_AUTH_JSON` fails the `muse usage` preflight.
- `.github/workflows/openwiki.yml` sets output `publishable` only when the generator exit status is 0 or 1, and `publish` runs only when that output is `true` and the run was not cancelled.

## Connections

- Workflows pin third-party actions by full SHA (for example `actions/checkout`, `oven-sh/setup-bun` with `bun-version: "1.4.0"`, `bazel-contrib/setup-bazel`, `actions/cache`, `actions/upload-artifact`) and invoke repository entry points including `bun run verify`-adjacent commands, `bun scripts/audit-gate.ts`, `bun run gate:boot`, `bun scripts/hindsight-lag.ts`, and `bun test packages/mcp-server/src/gpc/live.test.ts`.
- `.github/workflows/muse-review.yml` checks out `swcstudiospace/ultrathink` at the pinned `REVIEWER_REF` commit into `.muse-reviewer` and runs its `src/ship/muse-ci.ts`; `.github/workflows/openwiki.yml` fetches the same repository at a pinned commit into `$RUNNER_TEMP/generator` and runs its `src/wiki/cli.ts`. Both workflows download the Muse binary from a lookaside manifest URL.
- Jobs read repository variables `CI_ENABLED`, `CI_RUNNER`, `CI_REVIEW_RUNNER`, `BOOT_GATE`, and `ULTRATHINK_*` model variables, and secrets including `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, and `DEEPSEEK_API_KEY`. `.github/workflows/ci.yml` `live-stores` starts pinned Docker images for Databend and NATS and removes them under `if: always()`.

## Review notes

- Check that paired pins stay in sync: the Muse `MUSE_VERSION`/`MUSE_SHA256` pair appears in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, and reviewer/generator commit pins, the `uv` version-plus-digest, the `gitleaks` version-plus-digest in `.github/workflows/ci.yml`, and action SHAs are all hardcoded.
- Check any change to job-level `if` conditions, `permissions` (top-level `contents: read` versus the write grants in `muse-review` and `openwiki` `publish`), `concurrency` groups and `cancel-in-progress`, and fork-PR guards, since these gate who can run code and what tokens can write.
- Check that cleanup steps retain `if: always()` (Postgres stop in `ci.yml`, Docker removal in `live-stores`, credential removal in `openwiki.yml`) and that `openwiki` `publish` still receives content only via the uploaded artifact.
- Check `.github/dependabot.yml` `ignore` entries for `typescript`, `@​rivet-dev/agentos`, `@​rivet-dev/agentos-sandbox`, `@​agentos-software/claude-code`, and `sandbox-agent` when those dependencies or their consumers change.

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
