<!-- openwiki:v1 {"module":".github","sourcesHash":"2b23f18c2d4602ae8850743e7304dfda76a0958aea1f12d5a21487febd1e23c4","sourceSha":"e419f5297eaa8be09cbdaf6ca9bfa869662b7f21","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines GitHub automation for continuous integration, dependency updates, release builds, automated review, and wiki generation.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It is referenced by the `python-quality` and `verify` jobs in `.github/workflows/ci.yml`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). `.github/workflows/ci.yml` calls it to start PostgreSQL before tests and calls it again with `mode: stop` under `if: always()`. On start it writes `SUBSTRATE_TEST_PG_URL` to `$GITHUB_ENV` and appends the PostgreSQL binary directory to `$GITHUB_PATH`.
- `.github/workflows/bazel.yml` runs on pull requests, pushes to `main`, and `workflow_dispatch`. `.github/workflows/ci.yml` runs on pull requests, pushes to `main`, a weekly schedule, and `workflow_dispatch`. `.github/workflows/binaries.yml` and `.github/workflows/hindsight-lag.yml` have no pull-request trigger; the former is dispatch-only, the latter also runs weekly. `.github/workflows/muse-review.yml` runs on pull-request `opened`, `synchronize`, and `reopened` events and on dispatch with a required `pr_number` input. `.github/workflows/openwiki.yml` runs on pushes to `main` and dispatch with `max_pages` defaulting to `"30"`, and its `build` job exports a `publishable` output consumed by `publish`.
- `.github/dependabot.yml` configures weekly updates with `open-pull-requests-limit: 3` for `github-actions` and `bun` at `/`, `pip` at `/packages/miner` and `/packages/dispatcher`, and `cargo` at `/tools/expander-ledger-proof`, grouping `minor` and `patch` updates.

## Contracts

- Actions and workflows pin external actions to full commit SHAs, Bun to `1.4.0` in most jobs, `uv` to `0.13.4` with a SHA-256 verified by `sha256sum -c -`, and `gitleaks` in `.github/workflows/ci.yml` the same way. `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` each check a downloaded Muse manifest SHA-256 against a pinned value before installing, and pin the reviewer or generator source from `swcstudiospace/ultrathink` to a 40-hex commit.
- `.github/workflows/bazel.yml` exits 1 if a tracked `user.bazelrc` exists in any letter case, if any tracked file has git mode `120000`, or if `MODULE.bazel.lock` changes after `bazel mod deps --lockfile_mode=update`. It then runs `bazel build //... --config=ci` and `bazel test //... --config=ci --local_test_jobs=3 --test_env=PATH`; its lockfile artifact upload uses `continue-on-error: true` and `if-no-files-found: ignore`, unlike `.github/workflows/binaries.yml`, which uses `if-no-files-found: error` for `dist/bin`.
- Jobs gate execution in code: most `.github/workflows/ci.yml` jobs and `.github/workflows/binaries.yml` and `.github/workflows/hindsight-lag.yml` require `vars.CI_ENABLED == 'true'`; several jobs exclude fork pull requests by comparing `github.event.pull_request.head.repo.full_name` to `github.repository`; `boot-gate` additionally requires `vars.BOOT_GATE == 'true'` and sets `continue-on-error: true`. Top-level `permissions` are `contents: read` where declared; `.github/workflows/muse-review.yml` grants its job `contents: write`, `checks: write`, and `pull-requests: write`, and `.github/workflows/openwiki.yml` grants only its `publish` job `contents: write`.
- `.github/actions/scratch-postgres/action.yml` exits 1 when no `initdb` is found under `/usr/lib/postgresql/*/bin` after its `apt-get` fallback attempts, when a required tool is missing from `PATH`, or when `mode` is neither `start` nor `stop`. In `stop` mode it runs `pg_ctl ... stop` only if `$RUNNER_TEMP/scratch-pg/data/postmaster.pid` exists. `.github/workflows/muse-review.yml` exits 1 when PR number, ref, SHA, or author remains empty after event, input, and `gh pr view` resolution. `.github/workflows/openwiki.yml` sets `publishable=true` only when the wiki CLI exit status is 0 or 1, removes `$HOME/.config/muse/auth.json` under `if: always()` in `build`, and `publish` exits 0 without committing when the staged diff is empty.
- Concurrency is set per workflow: `.github/workflows/bazel.yml` and `.github/workflows/ci.yml` use `cancel-in-progress: true`; `.github/workflows/muse-review.yml`, `.github/workflows/openwiki.yml`, and `.github/workflows/hindsight-lag.yml` use `false`.

## Connections

- Workflows invoke repository code including `bun run verify`-adjacent commands in `.github/workflows/ci.yml` (`bunx tsc --noEmit`, `bunx biome lint`, `bun test`, `bun run check:phase-close`, `uvx ruff@​0.17.8`, `mypy@​1.18.2`, `pytest` suites), `bun run build:binaries` in `.github/workflows/binaries.yml`, `bun scripts/audit-gate.ts` and `bun scripts/hindsight-lag.ts` for audit and lag jobs, and `src/ship/muse-ci.ts` from the reviewer checkout in `.github/workflows/muse-review.yml`.
- Scripts depend on runner state and configuration through `RUNNER_TEMP`, `$GITHUB_PATH`, `$GITHUB_ENV`, `$GITHUB_OUTPUT`, repository variables `CI_ENABLED`, `CI_RUNNER`, `CI_REVIEW_RUNNER`, and `BOOT_GATE`, and secrets including `GITHUB_TOKEN`, `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, and `DEEPSEEK_API_KEY`. `.github/actions/scratch-postgres/action.yml` depends on PostgreSQL binaries under `/usr/lib/postgresql/*/bin` or `apt-get` packages and on `python3` to select a loopback port.

## Review notes

- Check that any version bump updates its paired hash or pin in the same file and, for the Muse binary, in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`; also check the reviewer and generator commit pins against the descriptions in those files.
- Check changes to `if:` conditions, `permissions:`, `concurrency:`, and `persist-credentials:` values, since these control which events reach a runner and what the job token can do. Verify fork pull-request exclusions remain on jobs that execute repository code.
- Check that checksum verification (`sha256sum -c -` or manifest comparison) still precedes execution of downloaded binaries, that `.github/workflows/ci.yml` still stops the scratch database under `if: always()`, and that failure behaviour such as `if-no-files-found`, `continue-on-error`, and explicit `exit 1` paths matches the intended job severity.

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
