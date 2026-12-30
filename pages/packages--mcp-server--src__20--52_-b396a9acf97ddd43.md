<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/52)","sourcesHash":"edec068bbfbabbbbf23c98a4fa21c15199931fa5e2663f540089d69ca6a87ef6","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-errors.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (20/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure policy and evaluation helpers alongside the GreptimeDB ledger client used by the MCP server.

## Interface

- `packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `versionPolicy`, `publicationStatus`, `isAllowedToRun`, and `claimDecision`, plus related status and binding types.
- `packages/mcp-server/src/gate-precedent.ts` exports `gatePrecedentFromEnv`, `contentWords`, `jaccard`, and `findPrecedents`, with constants for applied-action naming, session prefix, score, age, match, and ruling limits.
- `packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead`.
- `packages/mcp-server/src/golden-recall-eval.ts` exports `GOLDEN_PLANES`, `GOLDEN_RECALL_FIXTURES`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, `remoteGoldenPlanes`, and `evaluateGoldenRecall`.
- `packages/mcp-server/src/governed-forget.ts` exports `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, `buildReceipt`, `FORGET_NOT_REACHED`, `FORGET_NOTE_MAX`, and re-exports `FORGET_PAYLOAD_ENTRY_IDS`.
- `packages/mcp-server/src/greptime-errors.ts` exports `GreptimeError` with a `missingTable` flag; `packages/mcp-server/src/greptime-mode.ts` exports the Greptime recall mode parser, evidence-row helper, recorded-row list, and enforce gate; `packages/mcp-server/src/greptime-recall.ts` re-exports those and adds `queryTerms`, `greptimeEventsFor`, and `greptimeAdditions`.
- `packages/mcp-server/src/greptime.ts` exports `GreptimeClient`, error subclasses, column and limit constants, `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, and `epochMsAnyUnit`; only part 1 of this file was shown.

## Contracts

- `parseFsmBindings` returns a problem for invalid JSON, non-object input, more than `FSM_MAX_BINDINGS` entries, empty repository keys, unknown fields, or names failing its pattern; `versionPolicy` refuses invalid, immutable, or non-forward versions and allows same-version republish only when digests match.
- `publicationStatus` checks pin presence, contract staleness, matching submission digest, verdict presence, corpus staleness, then pass/fail; `isAllowedToRun` is true only for `conformant`, and `claimDecision` refuses only in `enforce` mode for non-conformant statuses while `shadow` proceeds with an advisory.
- `findPrecedents` marks a match `binding` only when it is exact, has at least two rulings, full agreement, a recent latest ruling, and an applicable top answer; otherwise matches are `advisory`, and only a binding best match yields `answer-from-precedent`.
- `readGitTip` and related helpers return null fields, `unavailable`, or `null` for unreadable checkouts, invalid SHAs, failed git calls, or timeouts rather than throwing in the shown code.
- `evaluateGoldenRecall` treats invalid `topK` as a skipped no-op, skips planes whose calls fail or time out, preserves hits counted before a mid-run failure, and emits labeled `regression` findings only when a baselined plane was actually queried and falls below baseline.
- `parseSelector` requires exactly one selection form; `planDigest` hashes sorted entry id, state, scope, and kind rows; `buildReceipt` reports `complete` only when no plane deletion is pending and the ledger write emitted.
- `GreptimeClient.sql` passes statements through `assertAppendOnly`; `alterTtl` accepts only listed TTL tables and duration-shaped values; `insertEvent` and `insertEvents` throw `DialectRefusal` for backslash-carrying events when the dialect is unprobed, and `recordIngest` throws `IngestNotRecorded` when its budget is exhausted, append mode is false, or both attempts fail.

## Connections

- `packages/mcp-server/src/fsm-contract-gate.ts` and `packages/mcp-server/src/governed-forget.ts` use `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`; the latter also depends on `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/memory-forget.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/gate-precedent.ts` depends on `packages/mcp-server/src/env-flag.ts` and `htilShapeFingerprint` from `packages/mcp-server/src/loop-htil-bus.ts`.
- `packages/mcp-server/src/git.ts` uses Node filesystem/path APIs and `Bun.spawnSync`.
- `packages/mcp-server/src/golden-recall-eval.ts` imports types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/greptime.ts` depends on `@​substrate/observability`, `@​substrate/ledger`, configuration and ledger-settings modules, SQL literal guards, redaction helpers, event sequencing, archive verification, and metrics-history helpers named in its imports.

## Review notes

- Check changes to version parsing, binding limits, name patterns, and status ordering in `packages/mcp-server/src/fsm-contract-gate.ts`, especially cases where missing evidence must not become `conformant`.
- Check precedent grouping, tallying, ranking, rounding, and age handling in `packages/mcp-server/src/gate-precedent.ts`; some key construction in the shown source is redacted, so do not infer it from surrounding code.
- Check timeout, chunked-deadline, skipped-plane, and denominator handling in `packages/mcp-server/src/golden-recall-eval.ts`.
- Check credential scrubbing order, breaker wrapping, append-only enforcement, chain-tip cache invalidation, ingest budgeting, and TTL/archive gating in `packages/mcp-server/src/greptime.ts`.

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
