<!-- openwiki:v1 {"module":"packages/worktree-snapshot","sourcesHash":"ce64bf7d85cfc1ddf6c650bbc47d9497d9a50773c0fd3f1f5a5ffe8cf3f191b9","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/worktree-snapshot/src/apply.ts","packages/worktree-snapshot/src/errors.ts","packages/worktree-snapshot/src/index.ts","packages/worktree-snapshot/src/journal.ts","packages/worktree-snapshot/src/lock.ts","packages/worktree-snapshot/src/paths.ts","packages/worktree-snapshot/src/pin.ts","packages/worktree-snapshot/src/plan.ts","packages/worktree-snapshot/src/policy.ts","packages/worktree-snapshot/src/proc-stat.ts","packages/worktree-snapshot/src/restore.ts","packages/worktree-snapshot/src/runner.ts","packages/worktree-snapshot/src/scenario.ts","packages/worktree-snapshot/src/snapshot.ts","packages/worktree-snapshot/src/testkit.ts","packages/worktree-snapshot/src/tree.ts","packages/worktree-snapshot/src/types.ts"]} -->
# packages/worktree-snapshot

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module captures exact worktree file state as git trees and restores it through a journaled, verified sequence of filesystem operations.

## Interface

`packages/worktree-snapshot/src/index.ts` re-exports the public surface. `snapshot`, `pinSnapshot`, `listPinned`, `readPinnedSnapshot`, `readPinnedSkipped`, and `sameTreeIgnoringSkipped` in `packages/worktree-snapshot/src/snapshot.ts` wrap `packages/worktree-snapshot/src/tree.ts` and `packages/worktree-snapshot/src/pin.ts`. `planRestore` in `packages/worktree-snapshot/src/plan.ts` returns a `RestorePlan`. `restore` and `recoverRestore` in `packages/worktree-snapshot/src/restore.ts` drive `packages/worktree-snapshot/src/apply.ts`, `packages/worktree-snapshot/src/journal.ts`, and `packages/worktree-snapshot/src/lock.ts`. Also exported are `acquireWorktreeLockWithin`, `CHECKPOINT_LOCK_FILE`, `spawnRunner`, `manifestOf`, `resolvePolicy` with its `DEFAULT_*` constants, pin limits from `packages/worktree-snapshot/src/pin.ts`, and eleven error classes from `packages/worktree-snapshot/src/errors.ts`. `applyOperation`, `applyOperations`, `makeApplyContext`, and `removeTemporaries` from `packages/worktree-snapshot/src/apply.ts` are called by `restore` and its internal `converge`.

## Contracts

`packages/worktree-snapshot/src/paths.ts` rejects empty, absolute, NUL-containing paths and any empty, `.`, `..`, or case-insensitive `.git` segment; `decodePath` rejects non-UTF-8 names and line breaks. Ids must match `^[A-Za-z0-9._-]{8,64}$` with extra dot rules. Modes are limited to `100644`, `100755`, and `120000`; other modes and gitlinks raise `UnsupportedPathError` in `packages/worktree-snapshot/src/tree.ts` and `packages/worktree-snapshot/src/plan.ts`.

In `packages/worktree-snapshot/src/apply.ts`, `resolveDestination` refuses a symlinked parent and raises `PathConflictError` for a non-directory parent. `writeTarget` skips a write when blob id and mode already match, raises `PathConflictError` when an `add` target exists with different content, removes only file-free directory trees, and replaces files via a `<​dest>.substrate-<​id>.tmp` rename. `deleteTarget` refuses directories. `pruneDirectories` removes only empty ancestors of deleted paths absent from the target tree.

`packages/worktree-snapshot/src/policy.ts` always merges defaults into `resolvePolicy`; callers add exclusions but do not remove them. Files over `maxFileBytes`, secret-pattern matches, nested repositories, and non-regular files are recorded as skipped in `packages/worktree-snapshot/src/tree.ts`.

`packages/worktree-snapshot/src/pin.ts` makes `pinTree` idempotent for the same tree and id and refuses a different tree under an existing id. Metadata must be a plain JSON object within `MAX_METADATA_BYTES`; skipped trailers are capped by `MAX_SKIPPED_ENTRIES` and `MAX_SKIPPED_BYTES`, and an unreadable present trailer raises `SnapshotPolicyError`.

`packages/worktree-snapshot/src/restore.ts` validates the target manifest against its tree, raises `RestoreDriftError` when drift exists and `force` is not true, pins a safety tree before writing the journal, verifies the rebuilt tree after applying, and routes failures to rollback, which throws `RestoreFailedError` or `RestoreVerifyError`. A `SimulatedCrash` from hooks is rethrown with the journal kept. `packages/worktree-snapshot/src/journal.ts` rejects malformed JSON and journals missing required fields.

## Connections

All git access goes through `packages/worktree-snapshot/src/runner.ts`, which spawns argv arrays without a shell, scrubs redirecting `GIT_*` variables, sets fixed `-c` config arguments, enforces a 120-second timeout and output caps, and can stream stdout to a file. `packages/worktree-snapshot/src/tree.ts` builds trees in a temporary index under the git directory using `ls-files`, `hash-object --no-filters`, `update-index`, and `write-tree`. Other dependencies are Node `fs`, `path`, `crypto`, `child_process`, and `os`. `packages/worktree-snapshot/src/lock.ts` uses `packages/worktree-snapshot/src/proc-stat.ts` to compare `/proc/<​pid>/stat` start ticks.

## Review notes

Check any change to path validation, glob matching, or `excludedByName` against secret, excluded, and skipped classifications, since skipped deletions are protected in `planBetween` while policy-excluded paths are partitioned separately. Check lock changes for the token re-read after breaking a stale lock and for foreign-host or unparseable locks remaining unbroken. Check apply changes for symlink-parent handling, `add` conflicts, directory retyping, and deepest-first pruning. Check pin changes for worktree scoping of checkpoint refs and for trailer truncation reporting. Check restore changes for journal state transitions, safety-pin ordering, and target-pin cleanup in `finish`.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/planning-report.ts`
- `packages/cli/src/session/prune.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/steer/repo.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/mcp-server/src/soak.testkit.ts`
- `scripts/docs-smoke.ts`
- `scripts/parity-check.ts`
- `scripts/rehearsal.ts`

## Files

- `packages/worktree-snapshot/src/apply.ts`
- `packages/worktree-snapshot/src/errors.ts`
- `packages/worktree-snapshot/src/index.ts`
- `packages/worktree-snapshot/src/journal.ts`
- `packages/worktree-snapshot/src/lock.ts`
- `packages/worktree-snapshot/src/paths.ts`
- `packages/worktree-snapshot/src/pin.ts`
- `packages/worktree-snapshot/src/plan.ts`
- `packages/worktree-snapshot/src/policy.ts`
- `packages/worktree-snapshot/src/proc-stat.ts`
- `packages/worktree-snapshot/src/restore.ts`
- `packages/worktree-snapshot/src/runner.ts`
- `packages/worktree-snapshot/src/scenario.ts`
- `packages/worktree-snapshot/src/snapshot.ts`
- `packages/worktree-snapshot/src/testkit.ts`
- `packages/worktree-snapshot/src/tree.ts`
- `packages/worktree-snapshot/src/types.ts`
