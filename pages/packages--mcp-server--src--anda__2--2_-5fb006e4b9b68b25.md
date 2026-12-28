<!-- openwiki:v1 {"module":"packages/mcp-server/src/anda (2/2)","sourcesHash":"bd985ab6dc9c483c0b703d5d11d76997e8e047f5beeb4af6000b755aece18dba","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/anda/session-cognition.ts","packages/mcp-server/src/anda/space-plan.ts","packages/mcp-server/src/anda/wiring.ts","packages/mcp-server/src/anda/write-admission.ts"]} -->
# packages/mcp-server/src/anda (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements Anda session cognition, space-provisioning plans, service wiring, and memory write-admission scoring under `packages/mcp-server/src/anda`.

## Interface

No external call sites are shown in the supplied source; the internal calls below are the call relationships visible here.

- `packages/mcp-server/src/anda/session-cognition.ts` exports `planRollbackSupersessions`, `applyRollbackPlan`, `canReadSpace`, `canWriteSpace`, `visibleSpaces`, `nexusMetricRows`, `selfTestReencodeQueue`, `laneClaimRecall`, `laneOutcomeObserve`, and `playbookProcedure`, plus the `RollbackAssertion`, `SupersessionRevision`, `RollbackPlan`, `RollbackApplyItemResult`, `RollbackApplyResult`, `NexusCounters`, `NexusMetricRow`, `NexusMetricRows`, `SelfTestFailure`, and `PlaybookProcedure` types, `SPACE_ACCESS_REASONS`/`SpaceAccessReason`/`SpaceAccess`, and `LANE_OUTCOMES`/`LaneOutcome`. `canReadSpace` and `canWriteSpace` both delegate to the private `canAccessSpace`; `applyRollbackPlan` calls `port.revise` sequentially.
- `packages/mcp-server/src/anda/space-plan.ts` exports `desiredSpaces`, `planSpaceProvisioning`, `planSpacesFromPort`, and `applySpacePlan`, plus `SpaceListPort`, `SpacePlanEntry`, and `SpacePlan`. `planSpacesFromPort` calls `desiredSpaces`, `planSpaceProvisioning`, and `port.listSpaces()`.
- `packages/mcp-server/src/anda/wiring.ts` exports the `AndaWiring` class with `composeForSearch`, `noteWrite`, `drainFormation`, and `stats`, the mode getters `recallActive`, `recallServes`, `formationActive`, and `ledgerActive`, `normalizeRecallText`, `salienceFromReceipt`, the path constants `ANDA_FORMATION_DEAD_FALLBACK_PATH`, `ANDA_FORMATION_QUEUE_FALLBACK_PATH`, and `ANDA_SALIENCE_FALLBACK_PATH`, the path functions `formationDeadLetterPath`, `formationQueueJournalPath`, and `salienceJournalPath`, and the `AndaEvidenceStore`, `AndaWiringDeps`, `AndaSearchSources`, `AndaComposedSearch`, and `AndaWiringStats` types.
- `packages/mcp-server/src/anda/write-admission.ts` exports `parseWriteAdmissionMode`, `memoryNearKey`, `sourceTrust`, `admissionScore`, `decideAdmission`, `judgeWrite`, and `memoryDedupeClusters`, plus `WRITE_ADMISSION_MODES`/`WriteAdmissionMode`, `REJECT_BELOW`, `ADMIT_AT_OR_ABOVE`, `ADMISSION_SEARCH_DEADLINE_MS`, `ADMISSION_EMBED_DEADLINE_MS`, `ADMISSION_CANDIDATES`, `SALIENCE_BY_KIND`, `SOURCE_TRUST`, `UNKNOWN_SOURCE_TRUST`, and the `AdmissionDecision`, `AdmissionRecord`, `AdmissionPorts`, `AdmissionInput`, `NearKeyRow`, and `DedupeCluster` types.

## Contracts

- In `packages/mcp-server/src/anda/session-cognition.ts`, text is capped at 20,000 chars, recall queries at 2,000, rollback plans and applies at 1,000 entries, re-encode queues at 50, and concept/procedure names at 2,000. `planRollbackSupersessions` skips entries without a non-empty id, finite `formedAtMs`, or string text, sorts by `formedAtMs` then id then original index, keeps the earliest duplicate id, supersedes only entries formed strictly after a valid checkpoint, and keeps entries already ending with that checkpoint's marker. `applyRollbackPlan` dedupes by id, sends non-string texts, empty/non-string spaces, missing `port.revise`, refusals, `revised: false`, malformed answers, thrown errors, and overflow entries to `pending` with a reason, and never throws. `canAccessSpace` checks the surface before the space, allows the own space, allows `SHARED_SPACE` only when `sharedFlag === true`, and otherwise returns `foreign-space`, `shared-not-enabled`, `invalid-surface`, or `invalid-space`; `visibleSpaces` returns `[]` for an invalid surface and lists a `shared` surface's own space only under the flag. `nexusMetricRows` emits six rows in fixed order (`anda.formed`, `anda.recalled`, `anda.probed`, `anda.probe_hits`, `anda.sleeps`, `anda.self_test_failures`), emitting `0` and naming the counter in `invalid` unless the value is a non-negative safe integer. `selfTestReencodeQueue` skips unusable entries, collapses and caps concepts, dedupes by JSON `[space, concept]`, and derives its key from a SHA-256 of that identity truncated to 16 hex chars. `laneClaimRecall` and `laneOutcomeObserve` return `null` for an invalid surface, empty fragments, or an outcome outside `LANE_OUTCOMES`; `playbookProcedure` counts `done` as a success, `failed` as a failure, and anything else as neither.
- In `packages/mcp-server/src/anda/space-plan.ts`, `desiredSpaces` dedupes candidates in first-occurrence order, substitutes the raw `` `sub-<​surface>` `` candidate when `spaceForSurface` returns `null`, and appends `SHARED_SPACE` only when a valid surface or the literal `shared` is present. `planSpaceProvisioning` dedupes desired names, refuses names with whitespace/control characters, non-`sub-` names, the `shared` suffix, or names where `spaceForSurface(suffix) !== space`, labels the rest `exists` or `create`, and reports matching counts. `applySpacePlan` always returns `{ ok: false, reason: ... }`.
- In `packages/mcp-server/src/anda/wiring.ts`, recall is active when `recallMode !== "off"` and serves only when `recallMode === "enforce"`, formation is active when `globalMode !== "off"`, and ledger decisions run when `ledgerMode !== "off"`. `composeForSearch` returns `null` when recall is inactive or the surface has no space, and returns `null` after incrementing `persistFailures` if composition throws; evidence-store insert failures also increment `persistFailures`. `noteWrite` returns `null` when formation is off and otherwise returns the outbox enqueue result. `drainFormation` returns a zero drain when formation is off or the outbox is empty, returns a failed drain after a thrown outbox drain, records `missing-observe-receipt` or `decision-failed` error outcomes per entry, and appends dead-letter, queue-journal, and salience-journal lines through helpers that catch write failures into `persistFailures`. The ledger `submit` dependency is the injected `submitMemo` only when `ledgerMode === "enforce"`; otherwise it is a function that throws. Decision-event publish failures increment `eventPublishFailures`.
- In `packages/mcp-server/src/anda/write-admission.ts`, `parseWriteAdmissionMode` returns `shadow` or `enforce` only for those trimmed, lowercased strings and `off` otherwise. `decideAdmission` rejects below `0.1`, admits at or above `0.3`, and defers between them. `judgeWrite` returns a defer with `score: null` and `novelty: null` when the near key is `null`, the candidate search or embed misses its 250 ms deadline or fails, the embed result is not `ok`, or vector counts/lengths mismatch; with no candidates novelty is `1`, with an exact near-key match novelty is `0`, and otherwise novelty is `1` minus the maximum clamped cosine similarity over at most 8 candidates. `sourceTrust` returns `UNKNOWN_SOURCE_TRUST` (`0.25`) for unlisted kinds. `memoryDedupeClusters` keeps only groups with more than one entry, sorts entry ids and content hashes, and orders clusters by `near_key`.

## Connections

- `packages/mcp-server/src/anda/session-cognition.ts` imports `createHash` from `node:crypto` and `SHARED_SPACE`, `spaceForSurface`, `NexusPort`, `NexusReason`, `ObserveInput`, and `RecallInput` from `packages/mcp-server/src/anda/port.ts`.
- `packages/mcp-server/src/anda/space-plan.ts` imports `SHARED_SPACE` and `spaceForSurface` from `packages/mcp-server/src/anda/port.ts`.
- `packages/mcp-server/src/anda/wiring.ts` imports `createHash` from `node:crypto`, `appendFile` from `node:fs/promises`, `AndaMode` from `packages/mcp-server/src/config.ts`, `AndaRecallRunRow` and `GreptimeClient` from `packages/mcp-server/src/greptime.ts`, and symbols from `packages/mcp-server/src/anda/formation.ts`, `packages/mcp-server/src/anda/decision-events.ts`, `packages/mcp-server/src/anda/ledger-decision.ts`, `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/anda/recall-compose.ts`, and `packages/mcp-server/src/anda/reliability.ts`.
- `packages/mcp-server/src/anda/write-admission.ts` imports `createHash` from `node:crypto`, `EmbeddingResult` from `packages/mcp-server/src/embed.ts`, `normalizeAssertion` from `packages/mcp-server/src/memory-contradiction.ts`, and `MemoryKind` and `Trust` from `packages/mcp-server/src/types.ts`.

## Review notes

- Check cap, ordering, dedupe, and truncation changes in `packages/mcp-server/src/anda/session-cognition.ts` against the sorted rollback order, the metric row order, and the `(space, concept)` re-encode identity, and confirm invalid inputs still land in `pending`, `invalid`, `null`, or an empty list rather than throwing.
- Check mode-gate and failure-counter changes in `packages/mcp-server/src/anda/wiring.ts`, especially the `shadow` versus `enforce` submit path, the probe-gated recall leg, and every catch that converts a failure into `persistFailures` or `eventPublishFailures`.
- Check threshold, deadline, candidate-limit, and trust-table changes in `packages/mcp-server/src/anda/write-admission.ts`, since each defer path returns a null score and each exact-duplicate or no-candidate path skips the embed call.
- Check name-validation changes in `packages/mcp-server/src/anda/space-plan.ts` against the `shared`-suffix guard and the `spaceForSurface(suffix) !== space` comparison, and confirm `applySpacePlan` still provisions nothing.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/anda-attention.ts`
- `packages/mcp-server/src/anda-docs.ts`
- `packages/mcp-server/src/anda-playbook.ts`
- `packages/mcp-server/src/anda-sleep.ts`
- `packages/mcp-server/src/anda-write-journal.ts`
- `packages/mcp-server/src/brief.ts`
- `packages/mcp-server/src/canary-golden-ports.ts`
- `packages/mcp-server/src/canary-golden-set.ts`
- `packages/mcp-server/src/canary-golden.ts`
- `packages/mcp-server/src/canary-parity.ts`
- `packages/mcp-server/src/cognition-runtime.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/forget.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/claims.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/mirror.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/testkit.ts`
- `packages/mcp-server/src/episode-consolidation.ts`
- `packages/mcp-server/src/fabric/types.ts`
- `packages/mcp-server/src/golden-recall-eval.ts`
- `packages/mcp-server/src/greptime-recall.ts`

## Files

- `packages/mcp-server/src/anda/session-cognition.ts`
- `packages/mcp-server/src/anda/space-plan.ts`
- `packages/mcp-server/src/anda/wiring.ts`
- `packages/mcp-server/src/anda/write-admission.ts`
