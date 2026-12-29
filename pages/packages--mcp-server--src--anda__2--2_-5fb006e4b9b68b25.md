<!-- openwiki:v1 {"module":"packages/mcp-server/src/anda (2/2)","sourcesHash":"fdb25a7f26607f23473c5d360a64124f2adfad03927059bb78ca5c300e0c2aba","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/anda/session-cognition.ts","packages/mcp-server/src/anda/space-plan.ts","packages/mcp-server/src/anda/wiring.ts","packages/mcp-server/src/anda/write-admission.ts"]} -->
# packages/mcp-server/src/anda (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

These files provide Anda session cognition, dry-run space provisioning, service wiring for recall/formation/ledger features, and memory write-admission scoring in `packages/mcp-server/src/anda`.

## Interface

- `packages/mcp-server/src/anda/session-cognition.ts`: exports `planRollbackSupersessions` and `applyRollbackPlan` with `RollbackAssertion`, `SupersessionRevision`, `RollbackPlan`, `RollbackApplyItemResult`, and `RollbackApplyResult`; `canReadSpace`, `canWriteSpace`, and `visibleSpaces` with `SPACE_ACCESS_REASONS`, `SpaceAccessReason`, and `SpaceAccess`; `nexusMetricRows` with `NexusCounters`, `NexusMetricRow`, and `NexusMetricRows`; `selfTestReencodeQueue` with `SelfTestFailure`; and `laneClaimRecall`, `laneOutcomeObserve`, and `playbookProcedure` with `LANE_OUTCOMES`, `LaneOutcome`, and `PlaybookProcedure`. No external callers are shown; `applyRollbackPlan` calls `port.revise`, and `canReadSpace`/`canWriteSpace` delegate to the internal `canAccessSpace`.
- `packages/mcp-server/src/anda/space-plan.ts`: exports `SpaceListPort`, `SpacePlanEntry`, `SpacePlan`, `desiredSpaces`, `planSpaceProvisioning`, `planSpacesFromPort`, and `applySpacePlan`. `planSpacesFromPort` calls `port.listSpaces()`, `desiredSpaces`, and `planSpaceProvisioning`.
- `packages/mcp-server/src/anda/wiring.ts`: exports `AndaWiring` with `composeForSearch`, `noteWrite`, `drainFormation`, and `stats`; `AndaWiringDeps`, `AndaEvidenceStore`, `AndaSearchSources`, `AndaComposedSearch`, `AndaWiringStats`, and `DeferredDecision`; helpers `normalizeRecallText` and `salienceFromReceipt`; and path constants/functions for formation dead-letter, formation queue, and salience JSONL files. Internally it calls `composeRecall`, `probeFirst`, `scoreParity`, the formation outbox, `decideAndLedger`, and `decisionEnvelope`.
- `packages/mcp-server/src/anda/write-admission.ts`: exports `WRITE_ADMISSION_MODES`, `parseWriteAdmissionMode`, thresholds and tables, `memoryNearKey`, `sourceTrust`, `admissionScore`, `decideAdmission`, `judgeWrite`, and `memoryDedupeClusters`, with `AdmissionPorts`, `AdmissionInput`, `AdmissionRecord`, `NearKeyRow`, and `DedupeCluster`. `judgeWrite` uses injected candidate-search and embedding ports.

## Contracts

- `planRollbackSupersessions` skips malformed assertions, sorts by `formedAtMs` then assertion ID, keeps the earliest duplicate ID, caps planning at 1,000 entries, keeps assertions at or before the checkpoint, and appends the rollback marker only when the text does not already end with that marker. `applyRollbackPlan` deduplicates plan entries, attempts at most 1,000 revisions sequentially, and puts refusals, `revised: false`, malformed answers, thrown port errors, invalid space, missing `revise`, non-string revision text, and overflow into `pending`.
- Space access checks surface validity before space validity. The shared space requires `sharedFlag === true`; another surface’s space returns `foreign-space`. `visibleSpaces` returns the own space first and the shared space only when enabled; a surface named `shared` returns the shared space only under the flag.
- `nexusMetricRows` emits six rows in fixed order; non-number, negative, non-finite, or non-safe-integer counters emit value `0` and add the counter key to `invalid`. `selfTestReencodeQueue` collapses and caps concept text, deduplicates by `(space, concept)`, skips unusable entries, and returns at most 50 jobs.
- Lane builders return `null` for invalid surfaces, empty graph/node/task/summary fragments, or outcomes outside `LANE_OUTCOMES`. `playbookProcedure` counts `done` as success, `failed` as failure, and other outcomes as neither.
- `desiredSpaces` deduplicates candidates, preserves first occurrence, and appends `sub-shared` only under its stated scope conditions. `planSpaceProvisioning` labels each desired space `create`, `exists`, or `refuse`. `applySpacePlan` always returns `ok: false`.
- `AndaWiring.composeForSearch` returns `null` when recall is off or the surface has no space, and catches composition errors as `null` with a persist-failure increment. `noteWrite` returns `null` when formation is off. `drainFormation` returns a zero pass when formation is off or the outbox is empty, and converts drain exceptions into a failed result. JSONL append failures increment `persistFailures`.
- `judgeWrite` computes `novelty × salience × trust`; scores below `0.1` reject, scores at or above `0.3` admit, and intermediate scores defer. Unsearchable text, search failure, embed failure, and vector mismatch defer with `score: null`. Exact duplicates get novelty `0`; no candidates get novelty `1`.

## Connections

- `session-cognition.ts` depends on `node:crypto` and `./port.ts` for `SHARED_SPACE`, `spaceForSurface`, `NexusPort`, `NexusReason`, `ObserveInput`, and `RecallInput`.
- `space-plan.ts` depends only on `./port.ts` for `SHARED_SPACE` and `spaceForSurface`; its port exposes only `listSpaces`.
- `wiring.ts` depends on `node:crypto`, `node:fs/promises`, `../config.ts`, `../greptime.ts`, `./formation.ts`, `./decision-events.ts`, `./ledger-decision.ts`, `./port.ts`, `./recall-compose.ts`, and `./reliability.ts`, plus injected store, submitter, deferred-decision, formation-gate, and decision-event callbacks.
- `write-admission.ts` depends on `node:crypto`, `../embed.ts`, `../memory-contradiction.ts` for `normalizeAssertion`, and `../types.ts`.

## Review notes

- Check caps and truncation: 20,000 text characters, 2,000 query/concept/name characters, 1,000 rollback entries, 50 re-encode jobs, 8 admission candidates, and 250 ms admission deadlines.
- Check ordering and deduplication in rollback plans, metric rows, desired spaces, re-encode jobs, and dedupe clusters.
- Check shared-space handling for invalid surfaces, invalid spaces, disabled sharing, foreign spaces, and the surface literally named `shared`.
- Check mode gates in `AndaWiring`: recall `off`/`shadow`/`enforce`, global formation mode, ledger mode, missing submitter, and missing evidence store.
- Check that failure paths preserve pending/error accounting rather than dropping entries: rollback `pending`, wiring `persistFailures`/`eventPublishFailures`, probe-gate counters, and admission defer reasons.
- Check admission table changes as policy changes: `SALIENCE_BY_KIND`, `SOURCE_TRUST`, `UNKNOWN_SOURCE_TRUST`, `REJECT_BELOW`, and `ADMIT_AT_OR_ABOVE`.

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
- `packages/mcp-server/src/dataplane/features/recall/decisions.ts`
- `packages/mcp-server/src/dataplane/features/recall/nexus.ts`
- `packages/mcp-server/src/dataplane/features/recall/shared.ts`
- `packages/mcp-server/src/dataplane/server/recall-ports.ts`

## Files

- `packages/mcp-server/src/anda/session-cognition.ts`
- `packages/mcp-server/src/anda/space-plan.ts`
- `packages/mcp-server/src/anda/wiring.ts`
- `packages/mcp-server/src/anda/write-admission.ts`
