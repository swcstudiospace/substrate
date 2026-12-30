<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/52)","sourcesHash":"a6ae2b7923d83a7e4aaccb38a2d8d2dd66151c47ee612022a7f65d2acf10c2e1","sourceSha":"30a770c32111d7ae6bb67dd3dc218ac0ad887d09","sources":["packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts","packages/mcp-server/src/golden-recall-eval.ts","packages/mcp-server/src/governed-forget.ts","packages/mcp-server/src/greptime-errors.ts","packages/mcp-server/src/greptime-mode.ts","packages/mcp-server/src/greptime-recall.ts","packages/mcp-server/src/greptime.ts"]} -->
# packages/mcp-server/src (20/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure gate, precedent, recall-eval and forget-planning helpers, local git reads, and the GreptimeDB ledger client.

## Interface

- `packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `versionPolicy`, `publicationStatus`, `isAllowedToRun`, `claimDecision`, and associated types including `FsmBinding`, `VersionRefusal`, `PublicationStatus`, `PinFacts`, `SubmissionFacts` and `ClaimDecision`.
- `packages/mcp-server/src/gate-precedent.ts` exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE`, `PRECEDENT_MAX_AGE_DAYS`, `PRECEDENT_MAX_MATCHES`, `PRECEDENT_MAX_RULINGS`, `gatePrecedentFromEnv`, `contentWords`, `jaccard`, `findPrecedents`, and types `PrecedentRow`, `PrecedentQuery`, `Ruling`, `PrecedentMatch`, `PrecedentResult`.
- `packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit` and `checkoutHead`.
- `packages/mcp-server/src/golden-recall-eval.ts` exports `GOLDEN_PLANES`, `GOLDEN_RECALL_FIXTURES`, `GOLDEN_RECALL_TOP_K`, `GOLDEN_RECALL_CALL_TIMEOUT_MS`, `remoteGoldenPlanes`, `evaluateGoldenRecall`, and types `GoldenPlane`, `GoldenRecallFixture`, `GoldenPlanePort`, `GoldenFinding`, `GoldenPlaneTally`, `GoldenEvalReport`.
- `packages/mcp-server/src/governed-forget.ts` exports `FORGET_NOTE_MAX`, `FORGET_NOT_REACHED`, `parseSelector`, `entryState`, `planEntry`, `planDigest`, `parseNote`, `buildReceipt`, re-exports `FORGET_PAYLOAD_ENTRY_IDS`, and types `ForgetSelector`, `EntryState`, `PlanEntry`, `Receipt`.
- `packages/mcp-server/src/greptime-errors.ts` exports `GreptimeError` with a `missingTable` flag; the seen portion ends inside a following comment, so nothing is said about the remainder.
- `packages/mcp-server/src/greptime-mode.ts` exports `GreptimeRecallMode`, `parseGreptimeRecallMode`, `RECORDED_GREPTIME_SOAK_ROWS`, `greptimeEvidenceRow`, `resolveGreptimeRecallMode` and `assertGreptimeEnforceAllowed`.
- `packages/mcp-server/src/greptime-recall.ts` exports `GREPTIME_RECALL_ROWS`, `GREPTIME_RECALL_MAX_GRAPHS`, `GREPTIME_RECALL_MAX_HITS`, `queryTerms`, `greptimeEventsFor`, `greptimeAdditions`, and re-exports the `greptime-mode.ts` names above.
- `packages/mcp-server/src/greptime.ts` is seen only as part 1 of 2. In that part it exports `DEFAULT_TIMEOUT_MS`, `GreptimeUnavailable`, `GreptimeBreakerOpen`, `DialectRefusal`, `IngestNotRecorded`, `sqlOp`, `queryLimit`, `chainTip`, `ttlOf`, `epochMsAnyUnit`, `GreptimeClient`, `GreptimeClientOptions` and many constants, query types and row types including `EVENT_COLUMNS`, `QUERYABLE_COLUMNS`, `MAX_QUERY_LIMIT`, `HourLeaf`, `CursorPosition`, `AnchorRow`, `AnchorCoverage`, `ExportWindowQuery` and `ExportPage`. Within the shown code, `GreptimeClient.sql` calls its private `send`, and `insertEvent`, `insertEvents`, `recordIngest` and `migrate` call `sql`, `probeDialect`, `appendModeEnabled`, `ensureIngestAppendMode` and `applyTtl`.

## Contracts

- `parseFsmMode` returns `off` unless the trimmed, lowercased input is exactly `shadow` or `enforce`. `parseFsmBindings` returns `{ok:false, problem}` for invalid JSON, non-object input, more than 100 entries, empty repository keys, non-object values, extra fields, or names failing its pattern; on success repository keys are trimmed and lowercased and `contract_id` defaults to `loop-contract`.
- `parseTableVersion` accepts only 1–4 dotted numeric parts of 1–6 digits. `versionPolicy` returns `version_invalid` for an unparsable next version, `version_immutable` for the same version with a different digest, `version_not_forward` for an older version, and allows a same-version same-digest republish.
- `publicationStatus` applies this precedence: no pin → `unpublished`; pin behind newest contract major → `contract-stale`; no submission matching pin version and digest → `unverified-pin`; matching submission without a verdict → `unevaluated`; verdict behind newest corpus → `corpus-stale`; otherwise `conformant` on `pass` and `non-conformant` on `fail`. `isAllowedToRun` is true only for `conformant`. `claimDecision` proceeds without advisory for `conformant`, refuses in `enforce` otherwise, and proceeds with an advisory in `shadow`.
- In `gate-precedent.ts`, `contentWords` lowercases, splits on non-alphanumerics, drops words under three characters and stop words, and truncates to five characters. `jaccard` returns 0 if either set is empty. `findPrecedents` groups rows by fingerprint, keeps exact matches or similar matches at or above `minScore` (default 0.6), caps matches at 5 and rulings per match at 5, and marks a match `binding` only when it is exact, has at least two rulings, has agreement 1, its latest ruling parses and is within `maxAgeDays` (default 180), and its top answer is applicable; `recommendation` is `answer-from-precedent` only when a binding match is among the kept matches.
- In `git.ts`, `isReadableCheckout` requires a string starting with `/`, no NUL byte, and existing path and `.git` entry. `readGitTip` returns null fields plus `unavailable` when unreadable or when the single `git log -1` call fails. `checkoutKnowsCommit` returns `null` for unreadable paths, malformed SHAs, or exit codes other than 0, 1 and 128; it returns `false` on 1 or 128. `checkoutHead` returns a full 40- or 64-hex SHA or `null`.
- In `golden-recall-eval.ts`, `evaluateGoldenRecall` floors a finite positive `topK`, treats non-finite or non-positive `topK` (except `+Infinity`) as a whole-run skip returning all planes skipped with no findings, slices returned ids to the effective top K, skips a plane after any failed or non-array plane call while preserving earlier tallies, and emits a `regression` finding only for a non-skipped plane with a defined baseline, at least one query and expected id, and hits below baseline. `topIdsWithin` rejects non-finite or non-positive timeouts, wraps the port promise before racing it, and chunks finite deadlines above the `setTimeout` ceiling.
- In `governed-forget.ts`, `parseSelector` requires exactly one of `entry_ids` or `scope` with `subject`; id lists must contain 1 to `MAX_FORGET_ENTRIES` non-empty strings and are deduplicated and sorted. `planDigest` hashes the canonical JSON of rows sorted by id containing id, state, scope and kind. `buildReceipt` sets `complete` only when `report.plane_pending === 0` and `report.ledger.emitted` are both true, and always includes `FORGET_NOT_REACHED` in `not_reached`.
- In `greptime-mode.ts`, `parseGreptimeRecallMode` maps `enforce` and `on` and otherwise returns `off`. `greptimeEvidenceRow` accepts only the shown `MF7-SOAK-<​date>-<​64 hex>` shape and lowercases the hex suffix. `assertGreptimeEnforceAllowed` throws for `enforce` unless the evidence row, after the same normalisation, equals a recorded row.
- In `greptime-recall.ts`, `queryTerms` lowercases, extracts letter/digit terms of at least three characters, deduplicates and caps at eight. `greptimeEventsFor` returns reduced events matching the given surface and at least one term, stopping at `max`, and returns none when there are no terms or `max <​= 0`. `greptimeAdditions` deduplicates by id and normalised text against served entries and derived hits and caps additions at `GREPTIME_RECALL_MAX_HITS`.
- In the seen part of `greptime.ts`, `GreptimeClient.sql` calls `assertAppendOnly` before `send`; `alterTtl` is the shown bypass and throws `AppendOnlyViolation` for tables outside `TTL_TABLES` or invalid durations. `send` maps 5xx and transport failures to `GreptimeUnavailable`, an open breaker to `GreptimeBreakerOpen`, and other non-2xx, non-JSON or malformed bodies to `GreptimeError` with `missingTable` derived from the response text. `insertEvent` and `insertEvents` throw `DialectRefusal` when the dialect is unprobed and any event carries a backslash, delete cached chain tips on insert failure, set tips after a stored row, and `recordIngest` throws `IngestNotRecorded` when its budget is exhausted, ingest append-mode is false, or both attempts fail.

## Connections

- `fsm-contract-gate.ts` imports only the `ParseOutcome` type from `repo-scope.ts`. `gate-precedent.ts` imports `envFlag` from `env-flag.ts` and `htilShapeFingerprint` from `loop-htil-bus.ts`. `git.ts` imports `existsSync` from `node:fs`, `join` from `node:path`, and uses `Bun.spawnSync`.
- `golden-recall-eval.ts` imports types from `anda/recall-compose.ts` and `config.ts`. `governed-forget.ts` imports `canonicalJson` and `sha256Hex` from `event.ts`, forget constants and `ForgetReport` from `memory-forget.ts`, `ParseOutcome` from `repo-scope.ts`, and `MemoryEntry` from `types.ts`.
- `greptime-recall.ts` imports `reduceEvent` from `memory-graph.ts`, types from `memory-recall.ts` and `memory-search.ts`, `normalizeRecallText` from `anda/wiring.ts`, and re-exports from `greptime-mode.ts`, which itself has no imports in the shown source.
- The seen part of `greptime.ts` imports from `@​substrate/observability`, `@​substrate/ledger`, `config.ts`, `greptime-errors.ts`, `ledger-settings.ts`, `sql-literal.ts`, `redact.ts`, `event-seq.ts`, `event.ts`, `ledger-period-archive.ts`, `types.ts` and `metrics-history.ts`.

## Review notes

- Check any change to precedence or ordering in `publicationStatus`, `versionPolicy`, `findPrecedents` sorting and binding criteria, and `evaluateGoldenRecall` skip and regression conditions, since later branches only run when earlier ones do not.
- Check env parsing boundaries: case and whitespace handling in `parseFsmMode` and `parseGreptimeRecallMode`, key normalisation and the name pattern in `parseFsmBindings`, and evidence-row normalisation against recorded rows in `greptime-mode.ts`.
- Check numeric edges in `golden-recall-eval.ts` (top-K flooring, timeout chunking, `+Infinity`) and in `greptime.ts` (`queryLimit` clamping, `epochMsAnyUnit` unit thresholds, chain-tip and hour-leaf cache eviction).
- In `greptime.ts`, check that new statements still go through `sql` or the single validated `alterTtl` path, that quoting uses the probed dialect, that credential scrubbing happens before clipping and before errors reach the plane gate, and that chain-tip cache updates or deletions follow every insert outcome.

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
