<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/52)","sourcesHash":"987cddde5e5ba6106b613c09f6050b0d6f63521439ba51ddf2631efca96ce6be","sourceSha":"c305f9b68c684e0969fbba9104642c2f983c22b2","sources":["packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-errors.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (20/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure gate, precedent, recall-eval and forget helpers, a read-only local git reader, and the GreptimeDB ledger client.

## Interface

- `packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode`, `FsmBinding`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `VersionRefusal`, `versionPolicy`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, `publicationStatus`, `isAllowedToRun`, `ClaimDecision`, and `claimDecision`.
- `packages/mcp-server/src/gate-precedent.ts` exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE`, `PRECEDENT_MAX_AGE_DAYS`, `PRECEDENT_MAX_MATCHES`, `PRECEDENT_MAX_RULINGS`, `gatePrecedentFromEnv`, `PrecedentRow`, `PrecedentQuery`, `contentWords`, `jaccard`, `Ruling`, `PrecedentMatch`, `PrecedentResult`, and `findPrecedents`.
- `packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead`, using `Bun.spawnSync` with fixed `git -C` argv.
- `packages/mcp-server/src/golden-recall-eval.ts` exports `GoldenPlane`, `GOLDEN_PLANES`, `remoteGoldenPlanes`, `GoldenRecallFixture`, `GOLDEN_RECALL_FIXTURES`, `GoldenPlanePort`, `GoldenFinding`, `GoldenPlaneTally`, `GoldenEvalReport`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, and `evaluateGoldenRecall`.
- `packages/mcp-server/src/governed-forget.ts` exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `ForgetSelector`, `parseSelector`, `EntryState`, `entryState`, `PlanEntry`, `planEntry`, `planDigest`, `parseNote`, `Receipt`, `buildReceipt`, and re-exports `FORGET_PAYLOAD_ENTRY_IDS`.
- `packages/mcp-server/src/greptime-errors.ts` exports `GreptimeError`; `packages/mcp-server/src/greptime-mode.ts` exports `GreptimeRecallMode`, `parseGreptimeRecallMode`, `RECORDED_GREPTIME_SOAK_ROWS`, `greptimeEvidenceRow`, `resolveGreptimeRecallMode`, and `assertGreptimeEnforceAllowed`; `packages/mcp-server/src/greptime-recall.ts` re-exports those mode names and exports `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms`, `greptimeEventsFor`, and `greptimeAdditions`.
- `packages/mcp-server/src/greptime.ts` (part 1 of 2 only) exports constants and types including `DEFAULT_TIMEOUT_MS`, `EVENT_COLUMNS`, `QUERYABLE_COLUMNS`, `MAX_QUERY_LIMIT`, `GreptimeClientOptions`, `GreptimeUnavailable`, `GreptimeBreakerOpen`, `DialectRefusal`, `IngestNotRecorded`, `EventQuery`, and `GreptimeClient` with methods shown such as `sql`, `migrate`, `alterTtl`, `insertEvent`, `insertEvents`, `recordIngest`, `readEvent`, and `eventStored`.

## Contracts

- `parseFsmMode` returns `off` unless the trimmed lowercased value is `shadow` or `enforce`; `parseFsmBindings` rejects invalid JSON, non-objects, more than 100 entries, empty repository keys, unknown fields, and names failing `NAME`, and stores repositories trimmed and lowercased. `versionPolicy` rejects unparsable versions, same-version different-digest as `version_immutable`, and older versions as `version_not_forward`; `publicationStatus` applies the order `unpublished`, `contract-stale`, `unverified-pin`, `unevaluated`, `corpus-stale`, then pass/fail, and only `conformant` passes `isAllowedToRun`; `claimDecision` blocks only in `enforce`.
- `findPrecedents` groups by fingerprint, scores non-exact groups by Jaccard over `contentWords`, caps matches and rulings at 5, and marks `binding` only for exact matches with at least two rulings, agreement 1, recent latest ruling, and applicable top answer; otherwise `advisory`, with recommendation `ask` unless a binding match exists.
- `isReadableCheckout` requires an absolute non-NUL path with existing path and `.git`; git helpers return null on non-zero exit or timeout, `checkoutKnowsCommit` distinguishes `false` for exit 1/128 from `null` otherwise, and `checkoutHead` accepts only 40- or 64-hex.
- `evaluateGoldenRecall` never counts unqueried fixtures, preserves hits before a plane failure, adds failing planes to `skippedPlanes`, emits a finding only when queried hits fall below a defined baseline, and returns a full skip report for non-positive or NaN `topK`. Timeouts are chunked at the `setTimeout` ceiling.
- `parseSelector` requires exactly one of `entry_ids` or `scope` with `subject`, dedupes and sorts ids, and rejects empty or oversized id lists; `planDigest` hashes sorted `[id, state, scope, kind]` rows; `buildReceipt` is complete only when `plane_pending` is 0 and the ledger emitted.
- `resolveGreptimeRecallMode` throws for `enforce` without a row present in `recordedRows` after `greptimeEvidenceRow` normalisation. `greptimeAdditions` dedupes by id and normalised text and caps output at 5.
- In the seen part of `packages/mcp-server/src/greptime.ts`, `sql` calls `assertAppendOnly` before `send`, `send` maps transport/5xx/breaker failures to `GreptimeUnavailable` subclasses, diagnostics pass through credential scrubbing before clipping, and `insertEvent` throws `DialectRefusal` when the dialect is unprobed and the event carries a backslash.

## Connections

- Imports include `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`, `envFlag`, `htilShapeFingerprint` from `loop-htil-bus.ts`, `canonicalJson`/`sha256Hex` from `event.ts`, forget constants from `memory-forget.ts`, `reduceEvent` and recall types, `normalizeRecallText`, `BreakerOpenError`/`callPlane` from `@​substrate/observability`, ledger settings, `assertAppendOnly`/`quote` from `sql-literal.ts`, redaction helpers, `seqOf`, period-archive helpers, and `@​substrate/ledger` hour helpers. `packages/mcp-server/src/greptime.ts` reads `GreptimeConfig` and `LedgerSettings` types and uses `globalThis.fetch` unless a transport is injected.

## Review notes

- Check changes to mode defaults, binding limits and name validation, version comparison with missing parts, and the precedence order in `publicationStatus`, since reordering changes run eligibility.
- Check precedent binding strictness, stop-word/stemming changes in `contentWords`, tally selection, and age/score thresholds, since loosening any one creates `binding` matches.
- Check git argv construction, timeout handling, and the `null` versus `false` distinction in `checkoutKnowsCommit`.
- Check golden-eval skipping, denominator counting, baseline absence, timeout chunking, and top-K normalisation to avoid manufactured or hidden regressions.
- Check forget selector exclusivity, digest inputs, and `complete` requiring both plane and ledger success.
- In Greptime changes, check every `send` bypass of `assertAppendOnly`, credential scrubbing order, dialect probing, chain-tip cache invalidation on insert failure, and ingest budget/record ordering.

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
