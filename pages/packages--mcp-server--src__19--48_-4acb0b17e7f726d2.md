<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/48)","sourcesHash":"d8c95de7b06c0bb6bb42c475da0302d4e6aae652af5a997766a4a4b5d0fd4baf","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (19/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides local git inspection, report-only recall evaluation, governed-forget planning helpers, the GreptimeDB recall leg, and the GreptimeDB ledger client.

## Interface

- In `packages/mcp-server/src/git.ts`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead` read a checkout; `readGitTip` and `checkoutHead` use the private `git` helper. It exports the `GitTip` interface.
- In `packages/mcp-server/src/golden-recall-eval.ts`, `evaluateGoldenRecall` judges fixtures through the injected `GoldenPlanePort.topIds`; `remoteGoldenPlanes` identifies non-loopback anda, hindsight, and lightrag planes. It exports `GOLDEN_PLANES`, empty `GOLDEN_RECALL_FIXTURES`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, and the fixture, finding, tally, and report types.
- In `packages/mcp-server/src/governed-forget.ts`, `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, and `buildReceipt` support plan/commit forgetting. It exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, related types, and re-exports `FORGET_PAYLOAD_ENTRY_IDS`.
- In `packages/mcp-server/src/greptime-mode.ts`, `parseGreptimeRecallMode`, `greptimeEvidenceRow`, `resolveGreptimeRecallMode`, and `assertGreptimeEnforceAllowed` implement the off/on/enforce gate. `packages/mcp-server/src/greptime-recall.ts` re-exports them and adds `queryTerms`, `greptimeEventsFor`, `greptimeAdditions`, and row/graph/hit caps.
- In `packages/mcp-server/src/greptime.ts` part 1, `GreptimeClient` exposes statement, migration, append-mode, dialect, event-insert, census, cursor, sequence, and lookup methods shown; free exports include `GreptimeError`, `GreptimeUnavailable`, `GreptimeBreakerOpen`, `AppendOnlyViolation`, `DialectRefusal`, `IngestNotRecorded`, `assertAppendOnly`, `quote`, `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, and `epochMsAnyUnit`.

## Contracts

- `git.ts` accepts only string absolute paths without NUL bytes where both the path and `.git` exist; it invokes `Bun.spawnSync` with fixed `git -C` argv and a 3,000 ms timeout. Read failures return null or `GitTip.unavailable`; `checkoutKnowsCommit` distinguishes true, false for exit 1/128, and null for unreadable input, invalid SHA shape, or other exits. `checkoutHead` accepts only 40- or 64-hex results.
- `golden-recall-eval.ts` treats non-positive or non-finite `topK` as a whole-run skip, preserves hits gathered before a plane failure, marks a rejecting, timing-out, or non-array plane skipped, and emits a regression only when a non-skipped, queried plane has a baseline and fewer hits. Chunked timers handle deadlines above the `setTimeout` ceiling.
- `governed-forget.ts` requires exactly one selector form, 1 to `MAX_FORGET_ENTRIES` non-empty ids (deduplicated and sorted), or non-empty trimmed scope and subject. `planDigest` hashes canonical JSON over sorted id/state/scope/kind rows. `buildReceipt` is complete only when no plane deletion is pending and the ledger emitted.
- `greptime-mode.ts` maps only `on` and `enforce` to those modes; `enforce` throws unless the evidence value matches the required row shape and appears in `recordedRows`, which is empty in the shown source.
- `greptime.ts` part 1 rejects batched or non-allowlisted statements under both backslash-escape readings, scrubs configured credentials from diagnostics, converts transport/5xx failures to `GreptimeUnavailable` and breaker refusal to `GreptimeBreakerOpen`, and refuses backslash-bearing events as `DialectRefusal` while the quoting dialect is unprobed.

## Connections

`git.ts` depends on `node:fs`, `node:path`, Bun, and the local `git` executable. `golden-recall-eval.ts` imports types from `anda/recall-compose.ts` and `config.ts`; `governed-forget.ts` imports from `event.ts`, `memory-forget.ts`, `repo-scope.ts`, and `types.ts`. `greptime-mode.ts` has no imports. `greptime-recall.ts` imports `memory-graph.ts`, `memory-recall.ts`, `memory-search.ts`, and `anda/wiring.ts`. `greptime.ts` imports `@​substrate/observability`, `@​substrate/ledger`, and several local config, redaction, event, archive, and metrics modules.

## Review notes

Check argv construction and path/SHA validation in `git.ts`; timeout, skipped-plane, denominator, and baseline logic in `golden-recall-eval.ts`; selector bounds and digest inputs in `governed-forget.ts`; evidence-registry matching in `greptime-mode.ts`; term filtering and deduplication caps in `greptime-recall.ts`; and, in `greptime.ts`, dual-reading SQL structure checks, credential scrubbing before clipping, chain-tip cache updates, and any bypass of `assertAppendOnly`.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/git.ts`
- `packages/mcp-server/src/golden-recall-eval.ts`
- `packages/mcp-server/src/governed-forget.ts`
- `packages/mcp-server/src/greptime-mode.ts`
- `packages/mcp-server/src/greptime-recall.ts`
- `packages/mcp-server/src/greptime.ts`
