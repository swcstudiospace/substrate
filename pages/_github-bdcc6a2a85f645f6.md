<!-- openwiki:v1 {"module":".github","sourcesHash":"b3eb9c467fee2b03fd1295c2e4fe32ac5094ba0c4d8cc4fd2b1165d73f038869","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the repository's GitHub automation: reusable composite actions, CI and release workflows, an automated reviewer, a wiki publisher, and Dependabot configuration.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It downloads `uv` 0.13.4 for `x86_64-unknown-linux-gnu` into `$RUNNER_TEMP`, appends `$RUNNER_TEMP` to `$GITHUB_PATH`, and runs `uv --version`. `.github/workflows/ci.yml` calls it in `python-quality` and `verify`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`). In `start` mode it writes `SUBSTRATE_TEST_PG_URL=[link removed]` to `$GITHUB_ENV`; the cluster lives in `$RUNNER_TEMP/scratch-pg`. `.github/workflows/ci.yml` calls it to start Postgres before tests and calls it with `mode: stop` in an `always()` step.
- `.github/workflows/bazel.yml` runs on pull requests, pushes to `main`, and `workflow_dispatch`; it runs `bazel mod deps`, `bazel build //... --config=ci`, and `bazel test //... --config=ci --local_test_jobs=3 --test_env=PATH`.
- `.github/workflows/ci.yml` runs on pull requests, pushes to `main`, a weekly Monday cron `17 3 * * 1`, and `workflow_dispatch`. Its jobs are `python-quality`, `secret-scan`, `verify`, `dependency-audit`, and `boot-gate`.
- `.github/workflows/binaries.yml` is `workflow_dispatch` only; it runs `bun install --frozen-lockfile` and `bun run build:binaries`, then uploads `dist/bin` as artifact `substrate-binaries`.
- `.github/workflows/hindsight-lag.yml` runs on cron `43 4 * * 1` and `workflow_dispatch`; job `lag` runs `bun scripts/hindsight-lag.ts`, and job `report-failure` runs the same script with `--report-failure` when `lag` fails.
- `.github/workflows/muse-review.yml` runs on pull-request `opened`, `synchronize`, and `reopened`, and on `workflow_dispatch` with required `pr_number` and optional `head_ref`, `head_sha`, `head_author`. Its `Resolve pull request` step outputs `number`, `ref`, `sha`, and `author`, then runs `.muse-reviewer/src/ship/muse-ci.ts`.
- `.github/workflows/openwiki.yml` runs on pushes to `main` and `workflow_dispatch` with `max_pages` default `"30"`. Job `build` outputs `publishable`; job `publish` downloads artifact `openwiki` and pushes branch `openwiki`.
- `.github/dependabot.yml` configures weekly updates for `github-actions`, `bun`, and `pip` in `/packages/miner` and `/packages/dispatcher`, each with `open-pull-requests-limit: 3` and a `minor-and-patch` group covering `minor` and `patch`.

## Contracts

- Most workflows set top-level `permissions: contents: read` and check out with `persist-credentials: false`. Exceptions shown are `muse-review` (job-level `contents: write`, `checks: write`, `pull-requests: write`), `hindsight-lag` (job-level `issues: write`), and `openwiki` `publish` (`contents: write`).
- `install-uv` verifies the downloaded tarball with `sha256sum -c -` against a fixed hash under `set -euo pipefail` before extracting it. `ci.yml` similarly verifies a pinned gitleaks 8.30.1 tarball before running it.
- `scratch-postgres` selects the last executable `initdb` found under `/usr/lib/postgresql/*/bin`; if none exists it tries `apt-get install` for `postgresql-16`, then `postgresql-17`, then `postgresql`, and exits 1 if still none is found. It installs `postgresql-$major-pgvector` when `/usr/share/postgresql/$major/extension/vector.control` is absent, verifies `initdb`, `pg_ctl`, `pg_isready`, and `createdb` are on `PATH`, obtains a port by binding `127.0.0.1:0` in Python, starts Postgres with `listen_addresses=127.0.0.1`, `fsync=off`, socket directory `$dir`, and `pg_ctl -w -t 60`, then runs `pg_isready -t 30` and `createdb`. `stop` runs `pg_ctl -m fast -w -t 60 stop` only when `$dir/data/postmaster.pid` exists; any other `mode` exits 1.
- `bazel.yml` fails before Bazel runs if `git ls-files` shows a tracked `user.bazelrc` (case-insensitive) or any tracked symlink (`git ls-files -s` mode `120000`). It fails if `bazel mod deps --lockfile_mode=update` leaves `MODULE.bazel.lock` dirty. Its upload-artifact step is `always()` with `continue-on-error: true` and `if-no-files-found: ignore`.
- `ci.yml` gates every job on `vars.CI_ENABLED == 'true'`; several jobs also exclude `schedule` and require same-repository pull requests. `boot-gate` additionally requires `vars.BOOT_GATE == 'true'` and is `continue-on-error: true`. `dependency-audit` excludes pull requests. `binaries.yml`, `bazel.yml`, `ci.yml`, and `muse-review.yml` skip fork pull requests by comparing `github.event.pull_request.head.repo.full_name` to `github.repository` where that condition appears.
- `muse-review.yml` pins reviewer source via `REVIEWER_REF` to a 40-hex commit of `swcstudiospace/ultrathink`, checks it out to `.muse-reviewer` with `persist-credentials: false`, appends `.muse-reviewer/`, `muse-review.json`, `manifest.json`, `muse-download`, and `muse-sha.txt` to `.git/info/exclude`, and runs the driver with an empty `$RUNNER_TEMP/bunfig.toml`, `--env-file=/dev/null`, `--no-install`, and `--tsconfig-override` pointing at the reviewer checkout. It sets `HEAD_REF` to empty when `github.actor` is `muse-code-review[bot]`. Its concurrency group is per pull request with `cancel-in-progress: false`.
- `muse-review.yml` and `openwiki.yml` both install Muse `1.4.18-R8587.1`: they fetch `manifest.json`, select a Linux x86/x64 entry with a URL and hash, fail if the manifest hash does not match the pinned `MUSE_SHA256`, then run `sha256sum -c` on the downloaded binary before installing it to `$RUNNER_TEMP/bin/muse`.
- `openwiki.yml` `build` runs only when `github.ref == 'refs/heads/main'`, fetches generator commit `cadc01fe66a4639ad4e84a52a565c769e1e61757` by OID before checkout, and sets `publishable=true` only when the wiki CLI exit status is 0 or 1. `publish` requires that output, performs no checkout step, replaces `index.md` and `pages` from the artifact, and exits 0 without committing when `git diff --cached --quiet` succeeds.

## Connections

- External binaries and sources: `github.com/astral-sh/uv` releases, `github.com/gitleaks/gitleaks` releases, `lookaside.facebook.com` Muse manifest, `swcstudiospace/ultrathink` for the reviewer and wiki generator, `omp.sh/install`, and npm package `@​qwen-code/qwen-code@​0.28.6`.
- Runner and package tools: `actions/checkout`, `actions/cache`, `actions/upload-artifact`, `actions/download-artifact`, `bazel-contrib/setup-bazel`, `oven-sh/setup-bun` with Bun `1.4.0`, `actions/setup-python` 3.10, and `actions/setup-node` 22.x.
- System packages via `apt-get`: PostgreSQL binaries under `/usr/lib/postgresql`, and matching `postgresql-$major-pgvector`.
- Repository scripts and entry points invoked: `scripts/hindsight-lag.ts`, `scripts/audit-gate.ts`, `bun run verify` counterparts in `ci.yml` steps, `bun run gate:boot`, `bun run build:binaries`, `bun run check:phase-close`, and the SpacetimeDB `verify` scripts under `infra/spacetime-control-plane` and `infra/spacetime-live-board`.
- Repository variables read: `CI_ENABLED`, `CI_RUNNER`, `CI_REVIEW_RUNNER`, `BOOT_GATE`, `ULTRATHINK_OPENROUTER_MODEL`, `ULTRATHINK_CLAUDE_REVIEW_MODEL`, and `ULTRATHINK_DEEPSEEK_REVIEW_MODEL`. Secrets read include `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, `MUSE_BOT_APP_ID`, `MUSE_BOT_PRIVATE_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, `SUBSTRATE_URL`, `SUBSTRATE_TOKEN`, and `MUSE_PANEL_SECRET`.

## Review notes

- Check every version bump for a matching hash or ref update: `uv` URL and SHA-256, gitleaks URL and SHA-256, `REVIEWER_REF`, Muse `MUSE_VERSION` with `MUSE_SHA256` in both workflows, Qwen `0.28.6`, Omp `v19.4.11`, Bun `1.4.0`, and pinned action SHAs.
- Check permission changes at both top and job level, `persist-credentials`, and any new secret or variable; confirm fork-pull-request and `CI_ENABLED` conditions still gate jobs that execute repository code.
- Check `scratch-postgres` changes for the `$GITHUB_ENV` export name, loopback bind, kernel-assigned port, `postmaster.pid` guard in `stop`, and the `pgvector` major-version match.
- Check `openwiki` changes for the build/publish split: `build` remains `contents: read`, `publish` keeps `contents: write` with no checkout, and `publishable` is set only for exit statuses 0 and 1.
- Check `muse-review` changes for the `.git/info/exclude` entries, empty `HEAD_REF` for `muse-code-review[bot]`, credential file modes `0600`/`0700`, and the Bun isolation flags on the driver invocation.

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
