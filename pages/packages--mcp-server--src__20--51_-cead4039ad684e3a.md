<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/51)","sourcesHash":"edec068bbfbabbbbf23c98a4fa21c15199931fa5e2663f540089d69ca6a87ef6","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-errors.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (20/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides gating, precedent, local Git, evaluation, governed forgetting, and GreptimeDB ledger support for the MCP server.

## Interface

No external call sites are shown in the provided sources, apart from re-exports noted below.

- `packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `versionPolicy`, `publicationStatus`, `isAllowedToRun`, `claimDecision`, and associated types.
- `packages/mcp-server/src/gate-precedent.ts` exports `PRECEDENT_*` constants, `gatePrecedentFromEnv`, `contentWords`, `jaccard`, `findPrecedents`, and precedent query, row, match, and result types.
- `packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead`.
- `packages/mcp-server/src/golden-recall-eval.ts` exports `GOLDEN_PLANES`, `GOLDEN_RECALL_FIXTURES`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, `remoteGoldenPlanes`, `evaluateGoldenRecall`, and report, fixture, port, finding, and tally types.
- `packages/mcp-server/src/governed-forget.ts` exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `FORGET_PAYLOAD_ENTRY_IDS`, `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, `buildReceipt`, and related types.
- `packages/mcp-server/src/greptime-errors.ts`, in the portion shown, exports `GreptimeError` with a `missingTable` flag.
- `packages/mcp-server/src/greptime-mode.ts` exports `GreptimeRecallMode`, `RECORDED_GREPTIME_SOAK_ROWS`, `parseGreptimeRecallMode`, `greptimeEvidenceRow`, `resolveGreptimeRecallMode`, and `assertGreptimeEnforceAllowed`.
- `packages/mcp-server/src/greptime-recall.ts` re-exports the Greptime mode API and exports `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms`, `greptimeEventsFor`, and `greptimeAdditions`.
- `packages/mcp-server/src/greptime.ts` is shown only as part 1 of 2. That portion defines `GreptimeClient`, error classes, query and anchor-related types, ledger constants, `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, and `epochMsAnyUnit`; client methods visible include `sql`, `probeDialect`, `migrate`, `alterTtl`, append-mode checks, `insertEvent`, `insertEvents`, `recordIngest`, and several bounded reads. The portion ends inside another method description, so nothing is stated about the remainder.

## Contracts

- FSM bindings accept at most 100 repositories; keys are normalized to trimmed lowercase, unknown fields and invalid names fail through `ParseOutcome`, and a missing `contract_id` defaults to `loop-contract`.
- Table versions must be one to four dotted numeric components of up to six digits. Republishing the same version and digest is allowed; the same version with another digest returns `version_immutable`, and an older version returns `version_not_forward`.
- Publication status is decided in order: `unpublished`, `contract-stale`, `unverified-pin`, `unevaluated`, `corpus-stale`, then `conformant` or `non-conformant`. Only `conformant` satisfies `isAllowedToRun`; `shadow` proceeds with an advisory, while `enforce` refuses other statuses.
- A precedent is `binding` only for an exact fingerprint with at least two rulings, complete agreement, a recent latest ruling, and an applicable top answer. `findPrecedents` returns at most five matches and five rulings per match, recommending `answer-from-precedent` only when a binding match remains.
- Git reads require an absolute, NUL-free path containing `.git`; commands use fixed argument arrays and a 3,000 ms timeout. `checkoutKnowsCommit` distinguishes `false` for exit codes 1 or 128 from `null` for an unreadable checkout, malformed SHA, or other failure.
- Golden recall is report-only: rejected or timed-out plane calls skip that plane, invalid `topK` skips all planes without findings, and a regression finding requires recorded baseline evidence from at least one answered fixture.
- Forget selectors require exactly one of entry IDs or scope plus subject; IDs are deduplicated and sorted. `planDigest` hashes sorted ID, state, scope, and kind rows. A receipt is complete only when no plane deletion is pending and the ledger entry was emitted.
- Greptime `enforce` throws unless the supplied evidence row is well-formed and present in the recorded-row registry, which is empty in the shown source. Greptime recall returns at most five additions, deduplicated by ID and normalized text.
- In the visible Greptime client, ordinary statements pass `assertAppendOnly`; credential scrubbing occurs before errors reach the plane gate, backslash-bearing events are refused while the quoting dialect is unknown, failed event inserts invalidate cached chain tips, and ingest confirmation is bounded by `INGEST_BUDGET_MS`.

## Connections

- `packages/mcp-server/src/fsm-contract-gate.ts` imports only the `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts`.
- `packages/mcp-server/src/gate-precedent.ts` depends on `envFlag` and `htilShapeFingerprint` from the environment-flag and HTIL-bus modules.
- `packages/mcp-server/src/git.ts` uses Node filesystem and path APIs plus `Bun.spawnSync`.
- `packages/mcp-server/src/golden-recall-eval.ts` imports types from recall composition and configuration modules; actual plane access is injected through `GoldenPlanePort`.
- `packages/mcp-server/src/governed-forget.ts` depends on canonical JSON and hashing, memory-forget constants and reports, repository-scope parsing types, and memory types.
- `packages/mcp-server/src/greptime-recall.ts` depends on event reduction, memory recall and search types, and recall-text normalization.
- The visible part of `packages/mcp-server/src/greptime.ts` depends on the observability plane gate, configuration, ledger settings, SQL-literal guards, redaction, event sequencing, archive verification, metrics history, event types, and ledger time helpers.

## Review notes

- Check FSM status precedence, version comparison with missing components, and binding normalization together; changing any one alters the run gate.
- Check precedent grouping, tally tie-breaking, applicability normalization, and age calculation, since one failure downgrades binding precedent.
- Preserve Git’s distinction between unavailable, negative, and positive answers, and verify timeout and malformed-SHA paths.
- Test golden-recall timeouts above the timer ceiling, late promise rejections, partial plane failures, absent baselines, and empty fixtures.
- Ensure forget-plan digest inputs cover every field whose change should invalidate a commit, and keep `not_reached` synchronized with `buildReceipt`.
- For Greptime changes, review credential scrubbing before gate recording, append-mode cache expiry, dialect probing, chain-tip invalidation, ingest retries, and every bypass of `assertAppendOnly`.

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
