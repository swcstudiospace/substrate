<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/52)","sourcesHash":"21dc953473264e550579d7e71072695a33b81dc7309aa2e6b54fa1b12bd7edd9","sourceSha":"28efc461a8f7ed96b74997fe70ee5d1462c01b76","sources":["packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-errors.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (20/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure gate and policy helpers, local git reads, a report-only recall evaluation, governed-forget planning, and the first part of the GreptimeDB ledger client.

## Interface

- `packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode`, `FsmBinding`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `VersionRefusal`, `versionPolicy`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, `publicationStatus`, `isAllowedToRun`, `ClaimDecision`, and `claimDecision`. No caller is shown in the provided source.
- `packages/mcp-server/src/gate-precedent.ts` exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE`, `PRECEDENT_MAX_AGE_DAYS`, `PRECEDENT_MAX_MATCHES`, `PRECEDENT_MAX_RULINGS`, `gatePrecedentFromEnv`, `PrecedentRow`, `PrecedentQuery`, `contentWords`, `jaccard`, `Ruling`, `PrecedentMatch`, `PrecedentResult`, and `findPrecedents`.
- `packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead` for `coord.drift_scan` callers named in the header.
- `packages/mcp-server/src/golden-recall-eval.ts` exports `GoldenPlane`, `GOLDEN_PLANES`, `remoteGoldenPlanes`, `GoldenRecallFixture`, `GOLDEN_RECALL_FIXTURES`, `GoldenPlanePort`, `GoldenFinding`, `GoldenPlaneTally`, `GoldenEvalReport`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, and `evaluateGoldenRecall`.
- `packages/mcp-server/src/governed-forget.ts` exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `ForgetSelector`, `parseSelector`, `EntryState`, `entryState`, `PlanEntry`, `planEntry`, `planDigest`, `parseNote`, `Receipt`, `buildReceipt`, and re-exports `FORGET_PAYLOAD_ENTRY_IDS`.
- `packages/mcp-server/src/greptime-errors.ts` exports `GreptimeError` with a `missingTable` flag; `packages/mcp-server/src/greptime-mode.ts` exports `GreptimeRecallMode`, `parseGreptimeRecallMode`, `RECORDED_GREPTIME_SOAK_ROWS`, `greptimeEvidenceRow`, `resolveGreptimeRecallMode`, and `assertGreptimeEnforceAllowed`; `packages/mcp-server/src/greptime-recall.ts` re-exports those and adds `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms`, `greptimeEventsFor`, and `greptimeAdditions`.
- `packages/mcp-server/src/greptime.ts` (part 1 only) exports `DEFAULT_TIMEOUT_MS`, `GreptimeUnavailable`, `GreptimeBreakerOpen`, `sqlOp`, `GreptimeClientOptions`, `DialectRefusal`, `IngestNotRecorded`, ingest/idempotency/coverage constants, `EVENT_COLUMNS`, `EVENT_COLUMN_LIST`, `QUERYABLE_COLUMNS`, `MAX_QUERY_LIMIT`, `DEFAULT_QUERY_LIMIT`, `MAX_RECENT_EVENTS`, `PAYLOAD_KEY_PATTERN`, `isPayloadValue`, `EventQuery`, row types, `queryLimit`, `chainTip`, `ttlOf`, `epochMsAnyUnit`, and `GreptimeClient` with methods visible in this part including `sql`, `docRefreshQuery`, `probeDialect`, `migrate`, `alterTtl`, `ensureAppendMode`, `appendModeEnabled`, `ensureIngestAppendMode`, `insertEvent`, `eventStored`, `insertEvents`, `eventKindCensus`, `eventsAfterSummary`, `tipSeq`, `readEvent`, `eventRowByHash`, and `recordIngest`.

## Contracts

- `parseFsmMode` returns `off` unless the trimmed lowercase value is `shadow` or `enforce`; `parseFsmBindings` returns `{ok:false, problem}` on invalid JSON, non-object JSON, more than 100 entries, an empty repository key, non-object values, unexpected fields, or names failing the shown regex, and lowercases repository keys on success. `versionPolicy` rejects unparseable versions as `version_invalid`, same-version different-digest as `version_immutable`, and older versions as `version_not_forward`; same version and digest is a republish. `publicationStatus` returns `conformant` only after pin, contract-major, digest-matching submission, verdict, and corpus-version checks pass; `claimDecision` proceeds without advisory only for `conformant`, refuses in `enforce`, and proceeds with an advisory in `shadow`.
- `findPrecedents` groups rows by fingerprint, treats fingerprint equality as exact with score 1, otherwise requires Jaccard similarity at or above `minScore`; a match is `binding` only when exact, with at least two rulings, agreement 1, a parseable latest time within the age limit, and applicability to offered options. `recommendation` is `answer-from-precedent` only when a kept binding match exists.
- `isReadableCheckout` requires an absolute non-NUL path that exists with a `.git` entry; `readGitTip` and `checkoutHead` return null fields or `unavailable` rather than throwing on unreadable input or failed `git log`, and `checkoutKnowsCommit` returns `null` for unreadable/invalid input or unexpected exit codes, `false` for exit codes 1 or 128, and `true` for exit code 0.
- `evaluateGoldenRecall` never manufactures a regression for a skipped plane, a plane without a baseline, or a plane with zero queried fixtures or expected ids; a rejecting or non-array plane leg is added to `skippedPlanes`, and an invalid `topK` returns all planes skipped with no findings.
- `parseSelector` requires exactly one of `entry_ids` or `scope` with `subject`, limits ids to `MAX_FORGET_ENTRIES`, deduplicates and sorts them, and `planDigest` hashes sorted `[id, state, scope, kind]` rows; `buildReceipt` sets `complete` only when `plane_pending` is 0 and the ledger emitted.
- `resolveGreptimeRecallMode` throws for `enforce` unless the evidence row is well-formed and present, after lowercase hex normalization, in `recordedRows`; `greptimeAdditions` caps output at `GREPTIME_RECALL_MAX_HITS` and deduplicates by id and normalized text.
- In the shown part of `packages/mcp-server/src/greptime.ts`, `sql` calls `assertAppendOnly` before `send`, `insertEvent` throws `DialectRefusal` for backslash-carrying events before the dialect is probed, `recordIngest` throws `IngestNotRecorded` when its budget is exhausted or ingest append mode is false, and `alterTtl` accepts only `TTL_TABLES` values with a valid Greptime duration.

## Connections

- `packages/mcp-server/src/fsm-contract-gate.ts` depends only on the `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts`; `packages/mcp-server/src/gate-precedent.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts` and `htilShapeFingerprint` from `packages/mcp-server/src/loop-htil-bus.ts`; `packages/mcp-server/src/git.ts` depends on Node `fs`/`path` and `Bun.spawnSync`.
- `packages/mcp-server/src/golden-recall-eval.ts` depends on types from `packages/mcp-server/src/anda/recall-compose.ts` and `packages/mcp-server/src/config.ts`; `packages/mcp-server/src/governed-forget.ts` depends on `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/memory-forget.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/greptime-recall.ts` depends on `packages/mcp-server/src/memory-graph.ts`, `packages/mcp-server/src/memory-recall.ts`, `packages/mcp-server/src/memory-search.ts`, and `packages/mcp-server/src/anda/wiring.ts`; the shown part of `packages/mcp-server/src/greptime.ts` depends on `@​substrate/observability`, `@​substrate/ledger`, and sibling modules including `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime-errors.ts`, `packages/mcp-server/src/ledger-settings.ts`, `packages/mcp-server/src/sql-literal.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/event-seq.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/ledger-period-archive.ts`, `packages/mcp-server/src/types.ts`, and `packages/mcp-server/src/metrics-history.ts`.

## Review notes

- Check changes to version parsing, pin-status ordering, precedent binding conditions, selector/digest inputs, enforce-evidence matching, git exit-code mapping, golden-recall skip/baseline handling, and Greptime statement construction against the exact branches above; for `packages/mcp-server/src/greptime.ts`, review only the shown part here and re-check the unseen remainder separately.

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
