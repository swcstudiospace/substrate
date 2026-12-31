<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/52)","sourcesHash":"88247369b7301165c30b5a475181cf6f0374bf9e012f6d99c95f4944f2224228","sourceSha":"ee4323dea20eed73b5037f9b85eeb2d3684a3749","sources":["packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-errors.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (20/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides contract gating, gate precedent, local Git reads, recall evaluation, governed forgetting, and Greptime ledger support for the MCP server.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/fsm-contract-gate.ts`: `FSM_MODES`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `versionPolicy`, `publicationStatus`, `isAllowedToRun`, and `claimDecision`, plus related types.
- `packages/mcp-server/src/gate-precedent.ts`: `PRECEDENT_*` constants, `gatePrecedentFromEnv`, `contentWords`, `jaccard`, and `findPrecedents`, plus row, query, ruling, match, and result types.
- `packages/mcp-server/src/git.ts`: `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead`.
- `packages/mcp-server/src/golden-recall-eval.ts`: `GOLDEN_PLANES`, `GOLDEN_RECALL_FIXTURES`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, `remoteGoldenPlanes`, and `evaluateGoldenRecall`, plus fixture, port, finding, tally, and report types.
- `packages/mcp-server/src/governed-forget.ts`: `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, `buildReceipt`, related types, and a re-export of `FORGET_PAYLOAD_ENTRY_IDS`.
- `packages/mcp-server/src/greptime-errors.ts`: `GreptimeError`, with a `missingTable` flag set only when the option is exactly `true`.
- `packages/mcp-server/src/greptime-mode.ts`: `parseGreptimeRecallMode`, `greptimeEvidenceRow`, `RECORDED_GREPTIME_SOAK_ROWS`, `resolveGreptimeRecallMode`, and `assertGreptimeEnforceAllowed`.
- `packages/mcp-server/src/greptime-recall.ts`: re-exports from `packages/mcp-server/src/greptime-mode.ts`, plus `GREPTIME_RECALL_*` constants, `queryTerms`, `greptimeEventsFor`, and `greptimeAdditions`.
- `packages/mcp-server/src/greptime.ts`: shown only in part 1, it exports `GreptimeClient`, error subclasses, SQL and ledger constants, row types, `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, and `epochMsAnyUnit`. No external call sites are shown except the re-export noted above.

## Contracts (invariants and failure behaviour the code enforces)

- `parseFsmMode` returns `off` unless the normalized value is `shadow` or `enforce`. `parseFsmBindings` returns a failure outcome for invalid JSON, non-object input, more than 100 entries, empty repository keys, unexpected fields, or names failing its pattern; repository keys are trimmed and lowercased.
- `versionPolicy` rejects unparsable versions, same-version changes with a different digest, and older versions; the same version and digest is a republish. `publicationStatus` checks, in order, missing pin, stale contract, unverified pin, missing verdict, stale corpus, then pass or fail. Only `conformant` satisfies `isAllowedToRun`; `claimDecision` blocks it only in `enforce` mode.
- In `packages/mcp-server/src/gate-precedent.ts`, a `binding` match requires an exact fingerprint, at least two rulings, complete agreement, recency within the configured age, and applicability to the offered options. `findPrecedents` returns at most five matches and five rulings per match.
- `packages/mcp-server/src/git.ts` accepts only absolute paths without NUL bytes where the path and `.git` exist, invokes `git` through `Bun.spawnSync`, and uses a 3,000 ms timeout. Read failures produce `null` fields or an `unavailable` value rather than a thrown error in `readGitTip`; `checkoutKnowsCommit` returns `null` when Git gives neither success nor exit code 1 or 128.
- `evaluateGoldenRecall` treats a non-positive or non-finite top-K as a no-op report, skips a plane after a failed or timed-out call, preserves earlier tallies, and creates a regression finding only when a queried plane has a baseline and fewer hits. `GOLDEN_RECALL_FIXTURES` is empty in the shown source.
- `parseSelector` requires exactly one selection form, deduplicates and sorts entry IDs, and bounds their count by `MAX_FORGET_ENTRIES`. `buildReceipt` is complete only when no plane deletion is pending and the ledger emission succeeded.
- `assertGreptimeEnforceAllowed` throws for `enforce` unless the normalized evidence row appears in `recordedRows`; the shown registry is empty. In the shown part of `packages/mcp-server/src/greptime.ts`, `sql` applies `assertAppendOnly` before sending, transport and 5xx failures become `GreptimeUnavailable`, and `recordIngest` throws `IngestNotRecorded` after its bounded attempts.

## Connections (what it depends on)

- `packages/mcp-server/src/fsm-contract-gate.ts` and `packages/mcp-server/src/governed-forget.ts` import `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`; the latter also imports from `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/memory-forget.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/gate-precedent.ts` imports `envFlag` and `htilShapeFingerprint`. `packages/mcp-server/src/git.ts` imports Node filesystem and path functions and uses the global `Bun` runtime.
- `packages/mcp-server/src/golden-recall-eval.ts` imports types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/greptime-recall.ts` imports from `packages/mcp-server/src/memory-graph.ts`, `packages/mcp-server/src/memory-recall.ts`, `packages/mcp-server/src/memory-search.ts`, and `packages/mcp-server/src/anda/wiring.ts`.
- The shown part of `packages/mcp-server/src/greptime.ts` imports from `@​substrate/observability`, `@​substrate/ledger`, and multiple sibling modules including `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime-errors.ts`, `packages/mcp-server/src/sql-literal.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/event.ts`.

## Review notes (what to check when it changes)

- Check precedence and boundary changes in status, version, selector, and precedent calculations, especially caps, sorting, digest comparisons, and timeout handling.
- Check whether failures remain explicit outcomes, skipped planes, unavailable Git results, or thrown ledger errors as the current code distinguishes them.
- Check changes to exported constants and empty registries or fixtures, since callers may depend on their current values.
- For `packages/mcp-server/src/greptime.ts`, review only the shown part 1 here; statements about the unseen remainder require the rest of the file.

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
