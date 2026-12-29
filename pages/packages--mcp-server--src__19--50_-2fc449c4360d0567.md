<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/50)","sourcesHash":"b3d9af8d9a40c421cf3358c07fc060cc79dac50ba7c8ab8cbd7089e9e743c071","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-errors.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (19/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides gating, precedent, evaluation, and forgetting policies, plus read-only Git access and the GreptimeDB ledger and recall clients.

## Interface

- `packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `versionPolicy`, `publicationStatus`, `isAllowedToRun`, and `claimDecision`, with types including `FsmBinding`, `VersionRefusal`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, and `ClaimDecision`. Within the shown code, `claimDecision` calls `isAllowedToRun`.
- `packages/mcp-server/src/gate-precedent.ts` exports precedent constants, `gatePrecedentFromEnv`, `contentWords`, `jaccard`, and `findPrecedents`, with `PrecedentRow`, `PrecedentQuery`, `Ruling`, `PrecedentMatch`, and `PrecedentResult` types.
- `packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead`.
- `packages/mcp-server/src/golden-recall-eval.ts` exports `GOLDEN_PLANES`, `GOLDEN_RECALL_FIXTURES`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, `remoteGoldenPlanes`, and `evaluateGoldenRecall`, plus fixture, port, finding, tally, and report types.
- `packages/mcp-server/src/governed-forget.ts` exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `FORGET_PAYLOAD_ENTRY_IDS`, `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, and `buildReceipt`.
- `packages/mcp-server/src/greptime-errors.ts` exports `GreptimeError`, carrying a `missingTable` boolean.
- `packages/mcp-server/src/greptime-mode.ts` exports `GreptimeRecallMode`, `RECORDED_GREPTIME_SOAK_ROWS`, `parseGreptimeRecallMode`, `greptimeEvidenceRow`, `resolveGreptimeRecallMode`, and `assertGreptimeEnforceAllowed`.
- `packages/mcp-server/src/greptime-recall.ts` re-exports the mode API from `packages/mcp-server/src/greptime-mode.ts` and exports recall limits, `queryTerms`, `greptimeEventsFor`, and `greptimeAdditions`.
- `packages/mcp-server/src/greptime.ts` exports `GreptimeClient`, error classes, column and limit constants, row types, `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, and `epochMsAnyUnit`. Only part 1 of this file was shown.

## Contracts

- `parseFsmBindings` rejects invalid JSON, non-objects, more than 100 entries, empty repository keys, unknown fields, and names failing its pattern; it lowercases trimmed repository keys and defaults `contract_id` to `loop-contract`.
- `versionPolicy` rejects unparsable versions, rejects an older version as `version_not_forward`, and rejects the same version with a different digest as `version_immutable`; the same version and digest is allowed as a republish.
- `publicationStatus` applies precedence in order: `unpublished`, `contract-stale`, `unverified-pin`, `unevaluated`, `corpus-stale`, then `conformant` or `non-conformant`. Only `conformant` satisfies `isAllowedToRun`. In `claimDecision`, `shadow` proceeds with an advisory for non-conformant statuses, while `enforce` refuses them.
- `findPrecedents` marks a match `binding` only when it is exact, has at least two rulings, has agreement `1`, is within the age limit, and is applicable to the offered options; otherwise confidence is `advisory`. Its recommendation is `answer-from-precedent` only when a kept binding match exists.
- `packages/mcp-server/src/git.ts` requires absolute, NUL-free paths with an existing `.git` entry, invokes `git` through `Bun.spawnSync` with an argument array and a 3,000 ms timeout, and uses `null` or `unavailable` results for unreadable checkouts. `checkoutKnowsCommit` distinguishes `false` for exit codes 1 or 128 from `null` for other failures.
- `evaluateGoldenRecall` skips a plane after rejection, timeout, or a non-array result, preserves hits tallied before a failure, and creates a regression finding only when a defined baseline exceeds actual hits for a plane that was queried with expected ids. An effective top-K of `0` returns all planes skipped with no findings.
- `parseSelector` requires exactly one of `entry_ids` or `scope` with `subject`; id selections are deduplicated and sorted. `planDigest` hashes sorted id, state, scope, and kind rows. `buildReceipt` sets `complete` only when `plane_pending === 0` and the ledger was emitted, and always includes `FORGET_NOT_REACHED`.
- `assertGreptimeEnforceAllowed` throws for `enforce` unless the evidence value matches the required format and appears in `recordedRows` after normalization.
- In the shown portion of `packages/mcp-server/src/greptime.ts`, `sql` calls `assertAppendOnly` before sending, `alterTtl` accepts only listed TTL tables and validated durations, and `send` maps transport, timeout, 5xx, and breaker failures to `GreptimeUnavailable` or `GreptimeBreakerOpen`, and other bad responses to `GreptimeError`. `insertEvent` throws `DialectRefusal` when the dialect is unprobed and the event carries a backslash; `recordIngest` throws `IngestNotRecorded` when its budget or attempts fail.

## Connections

- `packages/mcp-server/src/fsm-contract-gate.ts` imports only the `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts`.
- `packages/mcp-server/src/gate-precedent.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and `htilShapeFingerprint` from `packages/mcp-server/src/loop-htil-bus.ts`.
- `packages/mcp-server/src/git.ts` uses `node:fs`, `node:path`, and the global `Bun.spawnSync`.
- `packages/mcp-server/src/golden-recall-eval.ts` imports types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/governed-forget.ts` imports `canonicalJson` and `sha256Hex` from `packages/mcp-server/src/event.ts`, limits and report types from `packages/mcp-server/src/memory-forget.ts`, `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`, and `MemoryEntry` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/greptime-recall.ts` imports from `packages/mcp-server/src/memory-graph.ts`, `packages/mcp-server/src/memory-recall.ts`, `packages/mcp-server/src/memory-search.ts`, and `packages/mcp-server/src/anda/wiring.ts`.
- The shown portion of `packages/mcp-server/src/greptime.ts` imports `@​substrate/observability`, `@​substrate/ledger`, and multiple local modules including configuration, event, ledger-settings, SQL-literal, redaction, event-sequence, period-archive, metrics-history, and Greptime error modules.

## Review notes

- Check any change to status precedence, version comparison, binding validation, or `claimDecision` against every `PublicationStatus` value.
- Check precedent changes for grouping by fingerprint, tally tie-breaking, rounding, match ordering, and the five-match and five-ruling caps.
- Check Git changes for path validation, timeout handling, and the distinction between absent commits and unreadable checkouts.
- Check golden-recall changes for timeout chunking above the `setTimeout` ceiling, skipped-plane accounting, and denominators after partial failures.
- Check Greptime changes for credential scrubbing before clipping, breaker error mapping, chain-tip cache invalidation, append-mode caching, and ingest-budget behaviour.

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
