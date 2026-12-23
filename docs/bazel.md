# Bazel

This repository builds and tests with [Bazel](https://bazel.build) 9.4.0. Bazel is additive. The existing
tooling (Bun workspaces, the legacy CI) keeps working unchanged, and Bazel targets are added one package at
a time, next to the code they build.

## Layout

| Path | Purpose |
| --- | --- |
| `.bazelversion` | The Bazel version. Bazelisk reads it, and CI does too. |
| `MODULE.bazel` | Module and dependency declarations (bzlmod). Versions are exact. |
| `MODULE.bazel.lock` | The resolved dependency graph. It is committed and CI checks it. |
| `.bazelrc` | Shared flags, plus the `ci` config. |
| `.bazelignore` | Directories Bazel never loads (`node_modules` and build output). |
| `BUILD.bazel` | Targets, one per package that adopts Bazel. |
| `bazel/` | Shared test scaffolding (smoke tests, suite wrappers, the Python requirements lock). |

## Run locally

Install Bazelisk (`brew install bazelisk`, or the `@bazel/bazelisk` npm package). It fetches the version in
`.bazelversion`, then:

```sh
bazelisk build //...
bazelisk test //... --config=ci
```

Personal flags, such as a remote cache, go in `user.bazelrc` at the repository root. It is read when present
and must not be committed.

## How the suites are targeted

Bazel has no Bun ruleset, and `rules_js` does not consume `bun.lock`, so the Bun suites are **wrapped, not
re-platformed**: each `sh_test` copies the repository tree (the `:bun_tree` filegroup) into a writable
scratch directory, runs `bun install --frozen-lockfile`, and runs the repository's own runner
(`bun test <scope>`) there (`bazel/run_bun_suite.sh`). The Python packages and the Rust crate are native
targets.

| Target | What it runs |
| --- | --- |
| `//:bazel_smoke`, `//:python_smoke` | Baseline smoke tests (shell; hermetic Python 3.13 toolchain). |
| `//:bun_test_cli`, `//:bun_test_host`, `//:bun_test_collectors`, `//:bun_test_projector`, `//:bun_test_ledger`, `//:bun_test_observability`, `//:bun_test_audit`, `//:bun_test_evidence`, `//:bun_test_worktree_snapshot`, `//:bun_test_fleet`, `//:bun_test_corpus`, `//:bun_test_graph`, `//:bun_test_infra` | The named Bun workspace scope, wrapped as above. All green at introduction. |
| `//packages/miner:miner_tests`, `//packages/dispatcher:dispatcher_tests` | The two Python packages' pytest suites, against the `pip` hub (below). 367 tests, green at introduction. |
| `//tools/anda-contract:anda_contract` | The Rust crate as a `rust_library` under the hermetic `rules_rust` toolchain (1.98.1), dependencies spliced from the crate's own `Cargo.lock` by crate_universe. Builds in `//...`. |

The Python dependencies are pinned in `bazel/requirements_py.txt` to the exact versions the legacy CI
installs (`httpx==0.28.1`, `pytest==9.1.1`, from `.github/workflows/ci.yml`) plus their resolved transitive
closure; regenerate with `uv pip compile --python-version 3.13 --universal` if the CI pins move.

## Declared manual at introduction

Two wrapped suites and one Rust test are declared `tags = ["manual"]`, so `bazel test //...` skips them;
each carries its measured reason at the point of use in the BUILD file, and the legacy CI keeps covering
them:

- `//:bun_test_scripts` — baseline 1,589 pass / 23 skip / 3 fail. The three failures are the "offline
  exposure" tests, which score this repository's systemd units with the **host's** `systemd-analyze`
  against exposure ceilings calibrated on other hosts; this host's systemd scores them above the ceilings.
- `//:bun_test_mcp_server` — baseline 11,333 pass / 364 skip / 1 fail. The one failure
  (`ledger-archive.test.ts`, "archiveWindow > refuses before writing…") is deterministic with the plain
  runner from a fresh checkout — pre-existing, host-filesystem-layout sensitive, unrelated to Bazel.
- `//tools/anda-contract:anda_contract_test` — the crate's only test (`export_bindings`) **writes** the
  generated TypeScript bindings into `packages/mcp-server/src/planes/` as a side effect, which a sandboxed
  test cannot do against read-only runfiles. Regeneration stays on the documented cargo invocation; the
  library target above is the Bazel surface.

A note on parallelism: the wrapped Bun suites each perform a cold `bun install`; running the full
`//...` set at Bazel's default test parallelism on a loaded host can time wrappers out on contention
alone. The introduction receipts were taken with `--local_test_jobs=3`; every default target passed.

## Add a target

1. Add a `BUILD.bazel` next to the sources and load rules from their own module, for example
   `load("@rules_python//python:defs.bzl", "py_test")`.
2. If the rules need a new module, add `bazel_dep(name = ..., version = ...)` with an exact version to
   `MODULE.bazel`.
3. Run `bazel mod deps` and commit `MODULE.bazel.lock` with the change.
4. Run `bazel test //path/to/package/...` before you push.

## Lockfile policy

`.bazelrc` sets `--lockfile_mode=error`, so a build never rewrites the lockfile. CI runs
`bazel mod deps --lockfile_mode=update` and fails if `MODULE.bazel.lock` changes, which means the committed
lockfile is stale.

## CI

`.github/workflows/bazel.yml` runs on pushes to `main` and on pull requests from this repository, on the
runner named by the `CI_RUNNER` variable. It checks out with `persist-credentials: false`, sets up Bazel with
a pinned `bazel-contrib/setup-bazel` and the same Bun as `ci.yml`, checks the lockfile, then runs
`bazel build //... --config=ci` and `bazel test //... --config=ci --test_env=PATH` (the wrapped suites find
`bun` on `PATH`), with `--local_test_jobs=3`. A committed `user.bazelrc` or tracked symlink fails the job
before Bazel starts, and only pushes to `main` save caches. Actions are pinned to full commit SHAs. The
legacy CI workflow still runs beside it.

## Status

Introduced in one change: the root smoke targets, wrapped Bun targets for every workspace scope the root
`bun test` discovers, native pytest targets for `packages/miner` and `packages/dispatcher`, and the
`tools/anda-contract` Rust library. Measured baselines (Texas, bun 1.5.0, fresh origin/main checkout) are
recorded at each manual tag and in the table above.

Not migrated: nothing else — every suite the legacy CI runs has a Bazel target; the three manual entries
above are the only exclusions, each with its reason at the point of use.
