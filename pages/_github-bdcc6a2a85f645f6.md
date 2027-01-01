<!-- openwiki:v1 {"module":".github","sourcesHash":"acf76f505ea0312b5d0387f1fe7d8e556a2421b451d416330c9d97981179c1cd","sourceSha":"189c86bbdabcff0288e31893bc3f9f5a5db78fba","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory configures the repository's GitHub automation, including composite actions, Dependabot updates, and workflows for CI, reviews, binaries, and wiki publishing.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs that downloads uv 0.13.4, verifies its SHA-256, extracts it into `RUNNER_TEMP`, appends `RUNNER_TEMP` to `GITHUB_PATH`, and runs `uv --version`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`) and `database` (default `substrate_test`); in `start` mode it appends `SUBSTRATE_TEST_PG_URL` to `GITHUB_ENV`, and in `stop` mode it checks for `data/postmaster.pid` before invoking `pg_ctl stop`.
- `.github/workflows/ci.yml` triggers on `pull_request`, pushes to `main`, a weekly schedule, and `workflow_dispatch`, with jobs `python-quality`, `secret-scan`, `verify`, `dependency-audit`, `boot-gate`, and `live-stores`.
- `.github/workflows/bazel.yml` triggers on `pull_request`, pushes to `main`, and `workflow_dispatch`; `.github/workflows/binaries.yml` and `.github/workflows/hindsight-lag.yml` trigger only on `workflow_dispatch` and, for the latter, a weekly schedule; `.github/workflows/muse-review.yml` triggers on pull-request `opened`, `synchronize`, and `reopened` events plus `workflow_dispatch` with `pr_number`, `head_ref`, `head_sha`, and `head_author` inputs; `.github/workflows/openwiki.yml` triggers on pushes to `main` and `workflow_dispatch` with a `max_pages` input.
- `.github/dependabot.yml` configures weekly updates for `github-actions`, `bun`, and `pip`, each with `open-pull-requests-limit: 3` and grouping of `minor` and `patch` updates.
- Workflows call the local actions as `./.github/actions/install-uv` and `./.github/actions/scratch-postgres`; `openwiki` exposes a `publishable` job output consumed by its `publish` job.

## Contracts

- Most shell steps run with `set -euo pipefail`; checksum steps pipe pinned hashes to `sha256sum -c -` before extraction or execution in `.github/actions/install-uv/action.yml`, the `secret-scan` job in `.github/workflows/ci.yml`, and the Bun and Muse install steps in `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`.
- `.github/actions/scratch-postgres/action.yml` exits 1 when no PostgreSQL binaries are found under `/usr/lib/postgresql`, when `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is not on `PATH` after install, or when `mode` is neither `start` nor `stop`; it selects a loopback port by binding port 0, starts PostgreSQL with `listen_addresses=127.0.0.1`, waits with `pg_isready -t 30`, and creates the requested database.
- Jobs in `.github/workflows/ci.yml`, `.github/workflows/binaries.yml`, and `.github/workflows/hindsight-lag.yml` are gated on `vars.CI_ENABLED == 'true'`; several jobs also exclude fork pull requests by comparing `github.event.pull_request.head.repo.full_name` with `github.repository`, and `.github/workflows/bazel.yml` applies the same fork comparison without a `CI_ENABLED` gate.
- `.github/workflows/bazel.yml` exits 1 if a tracked file matches `user.bazelrc` case-insensitively, if any tracked entry has git mode `120000`, or if `MODULE.bazel.lock` changes after `bazel mod deps --lockfile_mode=update`; its lockfile upload step uses `if: always()` with `continue-on-error: true` and `if-no-files-found: ignore`, whereas `.github/workflows/binaries.yml` uses `if-no-files-found: error` for `dist/bin`.
- Top-level `permissions` are `contents: read` in `.github/workflows/bazel.yml`, `.github/workflows/binaries.yml`, `.github/workflows/ci.yml`, and `.github/workflows/openwiki.yml`; job-level grants add `issues: write` in `.github/workflows/hindsight-lag.yml`, `contents: write` in the `publish` job of `.github/workflows/openwiki.yml`, and `contents: write`, `checks: write`, and `pull-requests: write` in `.github/workflows/muse-review.yml`, whose top level also grants `checks: read` and `pull-requests: read`.
- Checkouts set `persist-credentials: false` except the `download-artifact` step in `.github/workflows/openwiki.yml`, which is not a checkout; concurrency uses `cancel-in-progress: true` in `.github/workflows/bazel.yml` and `.github/workflows/ci.yml` and `cancel-in-progress: false` in `.github/workflows/hindsight-lag.yml`, `.github/workflows/muse-review.yml`, and `.github/workflows/openwiki.yml`.
- `.github/workflows/muse-review.yml` exits 1 when PR number, ref, SHA, and author cannot all be resolved, when the Muse manifest has no Linux x86 artifact with URL and SHA-256, when the manifest SHA-256 differs from the pinned `MUSE_SHA256`, when `/usr/local/lib/muse-review/bun` already exists, or when installed Muse credentials fail the `muse usage` preflight; an invalid `QWEN_AUTH_JSON` bundle also exits 1.
- `.github/workflows/openwiki.yml` restricts its `build` job to `github.ref == 'refs/heads/main'`, sets `publishable=true` only when the wiki CLI exit status is 0 or 1, and requires that status to publish; its `publish` job deletes `index.md` and `pages` before copying the uploaded artifact and exits 0 without committing when the staged diff is empty.
- The `boot-gate` job in `.github/workflows/ci.yml` sets `continue-on-error: true` and additionally requires `vars.BOOT_GATE == 'true'`; `dependency-audit` excludes `pull_request` events.

## Connections

- External downloads include uv and gitleaks release tarballs, Bun 1.4.0 via `oven-sh/setup-bun` and a direct release zip, PostgreSQL and pgvector packages via `apt-get`, Databend and NATS container images by digest in `live-stores`, the Muse manifest and binary from `lookaside.facebook.com`, Qwen via `npm`, and Omp via `[link removed]`.
- Referenced repository paths include `scripts/audit-gate.ts`, `scripts/hindsight-lag.ts`, `scripts/build-binaries.ts` via `bun run build:binaries`, `bazel/run_bun_suite.sh` targets through Bazel commands, `packages/miner`, `packages/dispatcher`, `infra/vps/embed-standby`, `infra/spacetime-control-plane`, `infra/spacetime-live-board`, and `packages/mcp-server/src/gpc/live.test.ts`.
- `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml` fetch `swcstudiospace/ultrathink` at pinned commits `cf1de382ae17b3efdff6ec9850ba6787084ec681` and `cadc01fe66a4639ad4e84a52a565c769e1e61757` respectively, and invoke `src/ship/muse-ci.ts` and `src/wiki/cli.ts` from those checkouts.
- Runner selection uses `vars.CI_RUNNER`, `vars.CI_REVIEW_RUNNER`, or a literal `ubuntu-latest` / `ubuntu-24.04` fallback depending on the workflow; secrets are passed by name through step `env`, including `MUSE_OAUTH_TOKEN`, `MUSE_AUTH_JSON`, `QWEN_AUTH_JSON`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, and `DEEPSEEK_API_KEY`.

## Review notes

- Check every pinned version, SHA-256, action commit, and container digest together: the Muse `MUSE_VERSION` and `MUSE_SHA256` appear in both `.github/workflows/muse-review.yml` and `.github/workflows/openwiki.yml`, `REVIEWER_REF` is a 40-hex commit, and checkout and setup action pins differ between the `verify` and `live-stores` jobs in `.github/workflows/ci.yml`.
- Check any change to `if:` conditions against the fork-pull-request comparisons, `CI_ENABLED` and `BOOT_GATE` gates, schedule exclusions, and the `github.actor != 'muse-code-review[bot]'` empty-`HEAD_REF` branch in `.github/workflows/muse-review.yml`.
- Check permission changes at both top and job level, `persist-credentials` settings on checkouts of PR-controlled refs, and that the `publish` job in `.github/workflows/openwiki.yml` still performs no checkout.
- Check secret handling for added `echo` or upload steps: credential steps write files under `$HOME/.config/muse` or `$HOME/.qwen` with mode `0600`, `openwiki` removes its auth file with `if: always()`, and scratch-Postgres cleanup steps use `if: always()` in `verify` and `live-stores`.
- Check Dependabot `ignore` entries in `.github/dependabot.yml` when dependencies are migrated, since `typescript` major updates and minor and major updates for `@​rivet-dev/agentos`, `@​rivet-dev/agentos-sandbox`, `@​agentos-software/claude-code`, and `sandbox-agent` are currently excluded.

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
