<!-- openwiki:v1 {"module":".github","sourcesHash":"35349c4d38e5f121e691abbbb825ac09fcab635341fba263d19e692eefd7019d","sourceSha":"555a588e233ee0ee9fb09245e92ae5b31fb8ba75","sources":[".github/actions/install-uv/action.yml",".github/actions/scratch-postgres/action.yml",".github/dependabot.yml",".github/workflows/bazel.yml",".github/workflows/binaries.yml",".github/workflows/ci.yml",".github/workflows/hindsight-lag.yml",".github/workflows/muse-review.yml",".github/workflows/openwiki.yml"]} -->
# .github

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the GitHub Actions automation for continuous integration, dependency updates, code review, and wiki publication.

## Interface

- `.github/actions/install-uv/action.yml` is a composite action with no inputs. It downloads uv 0.13.4, verifies its SHA-256, extracts it into `RUNNER_TEMP`, appends that directory to `GITHUB_PATH`, and runs `uv --version`.
- `.github/actions/scratch-postgres/action.yml` is a composite action with inputs `mode` (default `start`, also accepts `stop`) and `database` (default `substrate_test`). On `start` it adds the PostgreSQL bin directory to `GITHUB_PATH` and writes `SUBSTRATE_TEST_PG_URL` to `GITHUB_ENV`.
- `.github/workflows/bazel.yml` runs on pull requests, pushes to `main`, and `workflow_dispatch`. It checks `MODULE.bazel.lock`, then runs `bazel build //... --config=ci` and `bazel test //... --config=ci`.
- `.github/workflows/ci.yml` runs on pull requests, pushes to `main`, a weekly schedule, and `workflow_dispatch`. Its jobs are `python-quality`, `secret-scan`, `verify`, `dependency-audit`, `boot-gate`, and `live-stores`; it invokes both local composite actions.
- `.github/workflows/binaries.yml` runs only on `workflow_dispatch`. It runs `bun install --frozen-lockfile` and `bun run build:binaries`, then uploads `dist/bin` as the `substrate-binaries` artifact.
- `.github/workflows/hindsight-lag.yml` runs weekly and on dispatch, invoking `scripts/hindsight-lag.ts`; a second job re-invokes that script with `--report-failure` after a failure.
- `.github/workflows/muse-review.yml` runs on pull-request `opened`/`synchronize`/`reopened` and on dispatch with `pr_number`, `head_ref`, `head_sha`, and `head_author` inputs. It runs `.muse-reviewer/src/ship/muse-ci.ts` from a second checkout.
- `.github/workflows/openwiki.yml` runs on pushes to `main` and on dispatch with `max_pages` (default `30`). Its `build` job outputs `publishable`; its `publish` job consumes the uploaded `openwiki` artifact.
- `.github/dependabot.yml` configures weekly updates for `github-actions`, `bun`, and `pip` in `/packages/miner` and `/packages/dispatcher`, each with `open-pull-requests-limit: 3` and a `minor-and-patch` group.

## Contracts

- Most jobs are gated in code: `ci.yml` and `hindsight-lag.yml` require `vars.CI_ENABLED == 'true'`; `boot-gate` also requires `vars.BOOT_GATE == 'true'`; several jobs skip pull requests whose head repository differs from `github.repository`; `binaries.yml` checks the same `CI_ENABLED` variable; `openwiki.yml` `build` requires `github.ref == 'refs/heads/main'`.
- Workflow-level `permissions` are `contents: read` in `bazel.yml`, `binaries.yml`, `ci.yml`, and `openwiki.yml`. Wider grants appear only at job level: `issues: write` in `hindsight-lag.yml`, `contents: write`/`checks: write`/`pull-requests: write` in the `muse-review` job, and `contents: write` in the `openwiki` `publish` job.
- Checkouts use pinned action revisions and `persist-credentials: false` in the workflows shown, except the `live-stores` job in `ci.yml`, which uses a different checkout and setup-bun revision than the other jobs in that file.
- `bazel.yml` exits 1 if `git ls-files` contains a case-insensitive `user.bazelrc` entry or any entry with mode `120000`, and exits 1 if `MODULE.bazel.lock` changes after `bazel mod deps --lockfile_mode=update`.
- The scratch-Postgres `start` path exits 1 when no `initdb` is found under `/usr/lib/postgresql/*/bin` after the install fallback, when any of `initdb`, `pg_ctl`, `pg_isready`, or `createdb` is missing from `PATH`, or when `mode` is neither `start` nor `stop`. It binds a Python socket to `127.0.0.1` port 0 to obtain the port, starts the server with `listen_addresses=127.0.0.1`, and `stop` invokes `pg_ctl` only if `postmaster.pid` exists.
- Downloads in `install-uv/action.yml`, the gitleaks step in `ci.yml`, and the Muse binary steps in `muse-review.yml` and `openwiki.yml` run `sha256sum -c -` before the extracted or installed binary is executed. The Muse steps also compare the manifest hash against the pinned `MUSE_SHA256` before downloading.
- `muse-review.yml` exits 1 if pull-request coordinates cannot be resolved to a non-empty number, ref, SHA, and author. `openwiki.yml` sets `publishable=true` only when the wiki CLI exits with status 0 or 1, and `publish` runs only when that output is `true`.

## Connections

- External actions are referenced by full commit SHA with a version comment, including `actions/checkout`, `actions/upload-artifact`, `actions/download-artifact`, `actions/cache`, `bazel-contrib/setup-bazel`, `oven-sh/setup-bun`, `actions/setup-python`, and `actions/setup-node`.
- External binaries are fetched from `github.com/astral-sh/uv`, `github.com/gitleaks/gitleaks`, and `lookaside.facebook.com`; Bun `1.4.0` is set up in `bazel.yml`, `binaries.yml`, `ci.yml`, `hindsight-lag.yml`, `muse-review.yml`, and `openwiki.yml`.
- Scripts and package commands invoked include `scripts/hindsight-lag.ts`, `scripts/audit-gate.ts`, `bun run build:binaries`, `bun run check:phase-close`, `bun run gate:boot`, and `verify` scripts under `infra/spacetime-control-plane` and `infra/spacetime-live-board`.
- `ci.yml` `live-stores` starts digest-pinned `datafuselabs/databend` and `nats` Docker containers and runs `packages/mcp-server/src/gpc/live.test.ts`.
- `muse-review.yml` and `openwiki.yml` check out `swcstudiospace/ultrathink` at a pinned commit, in the former as `.muse-reviewer` and in the latter as the wiki generator under `RUNNER_TEMP`.

## Review notes

- Check that pinned revisions, versions, and hashes change together where duplicated: the Muse `MUSE_VERSION`/`MUSE_SHA256` pair appears in both `muse-review.yml` and `openwiki.yml`, and the generator commit in `openwiki.yml` appears in both the header text and the fetch command.
- Check any change to job-level `permissions`, `persist-credentials`, the fork-head-repository condition, or the `CI_ENABLED`/`BOOT_GATE` conditions, since these are the only gating expressions in the job definitions shown.
- Check that `SUBSTRATE_TEST_PG_URL` producers and consumers stay aligned: `scratch-postgres` writes it to `GITHUB_ENV`, `ci.yml` starts the action before `bun test` and stops it in an `if: always()` step.
- Check artifact paths and names against consumers: `dist/bin` for `substrate-binaries`, and `index.md` plus `pages/*.md` for the `openwiki` artifact consumed by the `publish` job.
- In `dependabot.yml`, check the `ignore` entries for `typescript`, `@​rivet-dev/agentos`, `@​rivet-dev/agentos-sandbox`, `@​agentos-software/claude-code`, and `sandbox-agent` before widening the update types.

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
