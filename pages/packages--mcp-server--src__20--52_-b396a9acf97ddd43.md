<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/52)","sourcesHash":"fd3382941b17fa345610611faec40b2bb9ae9959024407191722a60942ff4dec","sourceSha":"669bdcadaa5529c055fa312240d287d496abbd18","sources":["packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-errors.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (20/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides gating, precedent lookup, local Git reads, recall evaluation, governed forgetting, and the GreptimeDB ledger client used by the MCP server.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `versionPolicy`, `publicationStatus`, `isAllowedToRun`, and `claimDecision`, plus `FsmBinding`, `PinFacts`, `SubmissionFacts`, and related types. No caller is shown in the provided source.
- `packages/mcp-server/src/gate-precedent.ts` exports `PRECEDENT_*` constants, `gatePrecedentFromEnv`, `contentWords`, `jaccard`, and `findPrecedents`. `findPrecedents` calls `htilShapeFingerprint` imported from `packages/mcp-server/src/loop-htil-bus.ts`.
- `packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead`.
- `packages/mcp-server/src/golden-recall-eval.ts` exports `GOLDEN_PLANES`, `GOLDEN_RECALL_FIXTURES`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, `remoteGoldenPlanes`, `evaluateGoldenRecall`, and the fixture, port, tally, finding, and report types. `evaluateGoldenRecall` calls the injected `GoldenPlanePort.topIds`.
- `packages/mcp-server/src/governed-forget.ts` exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, `buildReceipt`, and re-exports `FORGET_PAYLOAD_ENTRY_IDS`.
- `packages/mcp-server/src/greptime-errors.ts` exports `GreptimeError` with a `missingTable` flag.
- `packages/mcp-server/src/greptime-mode.ts` exports `GreptimeRecallMode`, `parseGreptimeRecallMode`, `RECORDED_GREPTIME_SOAK_ROWS`, `greptimeEvidenceRow`, `resolveGreptimeRecallMode`, and `assertGreptimeEnforceAllowed`.
- `packages/mcp-server/src/greptime-recall.ts` exports `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms`, `greptimeEventsFor`, and `greptimeAdditions`, and re-exports the `packages/mcp-server/src/greptime-mode.ts` names.
- `packages/mcp-server/src/greptime.ts` exports `GreptimeClient`, `GreptimeUnavailable`, `GreptimeBreakerOpen`, `DialectRefusal`, `IngestNotRecorded`, `sqlOp`, `chainTip`, `ttlOf`, `queryLimit`, `epochMsAnyUnit`, column and limit constants, and row/query types. Only part 1 of this file was provided.

## Contracts (invariants and failure behaviour the code enforces)

- `parseFsmMode` returns `off` unless the trimmed, lowercased value is `shadow` or `enforce`. `parseFsmBindings` rejects invalid JSON, non-object input, more than 100 entries, empty repository keys, unknown fields, and values not matching the name pattern; accepted repository keys are trimmed and lowercased.
- `versionPolicy` rejects unparsable versions as `version_invalid`, same-version different-digest as `version_immutable`, and older versions as `version_not_forward`. `publicationStatus` returns statuses in pin, contract-major, evidence, verdict, corpus-version, then outcome order; only `conformant` passes `isAllowedToRun`. `claimDecision` proceeds in `shadow` with an advisory and refuses in `enforce` unless allowed.
- `findPrecedents` groups rows by fingerprint, scores exact matches as `1` and others by `jaccard`, and drops non-exact matches below `0.6` by default. A match is `binding` only when exact, with at least two rulings, agreement `1`, latest ruling within the age limit, and the top answer applicable to the offered options. Results are capped at five matches and five rulings per match.
- `isReadableCheckout` requires an absolute path without NUL bytes where both the path and its `.git` entry exist. Git commands use `Bun.spawnSync` with argument arrays and a 3,000 ms timeout; failed reads return `null` internally. `checkoutKnowsCommit` returns `null` for unreadable checkouts, malformed SHAs, and non-1/non-128 failures, and `false` for exit codes 1 or 128.
- `evaluateGoldenRecall` treats a non-positive or non-finite `topK` as a whole-run skip, preserves hits recorded before a plane fails, marks a rejecting or timed-out plane as skipped, and creates a `regression` finding only when a plane was queried, has a recorded baseline, and falls below it.
- `parseSelector` accepts exactly one selector form: 1 to `MAX_FORGET_ENTRIES` non-empty entry IDs, deduplicated and sorted, or both `scope` and `subject`. `planDigest` hashes sorted ID, state, scope, and kind rows. `buildReceipt` sets `complete` only when `plane_pending` is 0 and the ledger was emitted.
- `resolveGreptimeRecallMode` throws for `enforce` unless the normalised evidence row appears in `recordedRows`; `RECORDED_GREPTIME_SOAK_ROWS` is empty in the provided source.
- In the provided part of `packages/mcp-server/src/greptime.ts`, `sql` calls `assertAppendOnly` before sending, `alterTtl` checks the table against `TTL_TABLES` and the duration with `isGreptimeDuration`, and transport or 5xx failures are converted to `GreptimeUnavailable` or `GreptimeBreakerOpen`. `insertEvent` and `insertEvents` throw `DialectRefusal` when the dialect is unprobed and any event carries a backslash, and `recordIngest` throws `IngestNotRecorded` after its bounded attempts fail.

## Connections (what it depends on)

- `packages/mcp-server/src/fsm-contract-gate.ts` imports only the `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts`.
- `packages/mcp-server/src/gate-precedent.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and `htilShapeFingerprint` from `packages/mcp-server/src/loop-htil-bus.ts`.
- `packages/mcp-server/src/git.ts` depends on `existsSync` and `join` from Node, the `git` executable, and `Bun.spawnSync`.
- `packages/mcp-server/src/golden-recall-eval.ts` depends on types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`, and on the caller-supplied `GoldenPlanePort`.
- `packages/mcp-server/src/governed-forget.ts` depends on `canonicalJson` and `sha256Hex` from `packages/mcp-server/src/event.ts`, forget limits and report types from `packages/mcp-server/src/memory-forget.ts`, and types from `packages/mcp-server/src/repo-scope.ts` and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/greptime-recall.ts` depends on `reduceEvent` from `packages/mcp-server/src/memory-graph.ts` and `normalizeRecallText` from `packages/mcp-server/src/anda/wiring.ts`.
- `packages/mcp-server/src/greptime.ts` depends on `@​substrate/observability`, `@​substrate/ledger`, and local configuration, redaction, SQL-literal, ledger-settings, event, archive, metrics, and sequence modules named in its imports.

## Review notes (what to check when it changes)

- Check FSM status precedence and version comparison together: a change to either can make a non-`conformant` table runnable or block a legitimate forward publish.
- Check binding-parser changes against the 100-entry cap, strict field set, name pattern, and lowercased repository keys.
- Check precedent changes against the binding conditions as a set; relaxing one condition changes when `answer-from-precedent` is returned.
- Check Git changes for absolute-path enforcement, argument-array invocation, timeout handling, and the `null` versus `false` distinction in `checkoutKnowsCommit`.
- Check golden-recall changes for timeout settling, skipped-plane accounting, and denominator handling after mid-run failures.
- Check forget changes for selector exclusivity, digest inputs, and the `complete` condition in receipts.
- Check Greptime changes for append-only enforcement, credential scrubbing before diagnostics are recorded, dialect probing before backslash-bearing writes, chain-tip cache invalidation on failed inserts, and the guarded `alterTtl` path.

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

- `packages/mcp-server/src/fsm-contract-gate.ts`
- `packages/mcp-server/src/gate-precedent.ts`
- `packages/mcp-server/src/git.ts`
- `packages/mcp-server/src/golden-recall-eval.ts`
- `packages/mcp-server/src/governed-forget.ts`
- `packages/mcp-server/src/greptime-errors.ts`
- `packages/mcp-server/src/greptime-mode.ts`
- `packages/mcp-server/src/greptime-recall.ts`
- `packages/mcp-server/src/greptime.ts`
