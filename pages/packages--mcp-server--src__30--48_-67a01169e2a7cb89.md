<!-- openwiki:v1 {"module":"packages/mcp-server/src (30/48)","sourcesHash":"a86918efa945ca82813b1aaf18a0baa8134359124fa26321251a55303956e36a","sourceSha":"01b24dcecb195ca3d5d85743b2ff76a7c23f634d","sources":["packages/mcp-server/src/loop-notary.ts","packages/mcp-server/src/loop-ops-receipts.ts","packages/mcp-server/src/loop-phase-checkpoint.ts","packages/mcp-server/src/loop-phase-scheduler.ts","packages/mcp-server/src/loop-phase-snapshot.ts","packages/mcp-server/src/loop-phase-states.ts","packages/mcp-server/src/loop-phase-templates.ts","packages/mcp-server/src/loop-phase-trace.ts","packages/mcp-server/src/loop-projection.ts","packages/mcp-server/src/loop-pstack.ts","packages/mcp-server/src/loop-recall-cache.ts","packages/mcp-server/src/loop-recall.ts","packages/mcp-server/src/loop-recovery.ts","packages/mcp-server/src/loop-replay-fast.ts","packages/mcp-server/src/loop-replay-trace.ts","packages/mcp-server/src/loop-replay-uniform.ts","packages/mcp-server/src/loop-replay.ts","packages/mcp-server/src/loop-retention.ts","packages/mcp-server/src/loop-retry-policy.ts","packages/mcp-server/src/loop-standby-proofs.ts","packages/mcp-server/src/loop-state-as-of.ts","packages/mcp-server/src/loop-state-schema.ts"]} -->
# packages/mcp-server/src (30/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides pure helpers for GSPL loop batching, replay, checkpointing, phase rules, recall, recovery, and ops reporting.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/loop-notary.ts`: `canonicalLeaf`, `batchGateTransitions`, `gateBatchRoot`, `anchorRecord`; types `LoopTransition`, `GatePhase`, `GateBatch`, `LoopAnchorRecord`. No caller is shown in the given sources.
- `packages/mcp-server/src/loop-ops-receipts.ts`: `computeLoopOpsDigest`, `renderLoopOpsSummary`, `renderLoopOpsInstallNote`, `renderLoopOpsDigest`, `LOOP_OPS_INSTALL_COMMANDS`, `LOOP_OPS_INSTALL_STATE`, and digest/night types.
- `packages/mcp-server/src/loop-phase-checkpoint.ts`: `parseCheckpointMode`, `snapshotSession`, `buildSnapshotNote`, `parseSnapshotNote`, `resumeFrom`, constants `LOOP_PHASE_SNAPSHOT_ACTION`, `CHECKPOINT_MODES`, `SNAPSHOT_MAX_NODES`, `RESUME_GAPS_MAX`, and snapshot/resume types.
- `packages/mcp-server/src/loop-phase-snapshot.ts`: `snapshotState`, `restoreSnapshot`, `SnapshotError`, `SNAPSHOT_VERSION`, `SNAPSHOT_INITIAL_CURSOR`, `PhaseSnapshotSchema`, snapshot types. `loop-phase-checkpoint.ts` calls `snapshotState` and `restoreSnapshot`.
- `packages/mcp-server/src/loop-phase-states.ts`: `LOOP_PHASE_STATES`, `PHASE_TRANSITIONS`, `isLoopPhaseState`, `isValidTransition`, `transitionError`, `LOOP_PHASE_TRANSITION_ERROR_CODE`, and related types. `loop-replay-trace.ts` calls `isLoopPhaseState` and `isValidTransition`.
- `packages/mcp-server/src/loop-phase-scheduler.ts`: `readySet`, `findCycle`, types `SchedulerNode`, `SchedulerEdge`.
- `packages/mcp-server/src/loop-phase-templates.ts`: `PHASE_TEMPLATES`, `instantiateTemplate`, `TemplateError`, types `PhaseTemplate`, `TemplateInstance`.
- `packages/mcp-server/src/loop-phase-trace.ts`: `phaseSpan`, types `PhaseSpanEvent`, `PhaseSpanAttrs`, `PhaseSpan`.
- `packages/mcp-server/src/loop-projection.ts`: `enrichNodeMetadata`, `PLAN_EVIDENCE_REF_PREFIX`, types `LoopNodeMetadata`, `EnrichedLoopGraphNode`.
- `packages/mcp-server/src/loop-pstack.ts`: `classifyPstack`, `gatePendingFor`, `pstackToLoopTransition`, `isHostedOrigin`, `hostedActor`, `validateHostedOrigin`, `parseHostedActor`, `recordPstackLoopEvent`, constants `PSTACK_HOST_STATES`, `HOSTED_ORIGINS`, `HOSTED_REFUSAL_CODES`, and hosted/pstack types.
- `packages/mcp-server/src/loop-recall.ts`: `buildRecallPack`, types `RecallPhase`, `RecallQuery`, `PriorNode`, `RecallLesson`, `FailurePattern`, `RecallSources`, `RecallPack`. `loop-recall-cache.ts`, `loop-recovery.ts` types, and `loop-standby-proofs.ts` call or reference it.
- `packages/mcp-server/src/loop-recall-cache.ts`: `getRecallPackCached`, `invalidateRecallCaches`, type `RecallCacheKey`.
- `packages/mcp-server/src/loop-recovery.ts`: `recoverFromFailure`, types `RecoveryFailure`, `RecoveryDeps`, `RecoveryLesson`, `RecoverFromFailureResult`.
- `packages/mcp-server/src/loop-replay.ts`: `replayGraph`, `diffReplay`, `replayAnchorCheck`, `replayFindings`, `scheduledReplayFindings`, and replay types. `loop-replay-fast.ts` and `loop-replay-uniform.ts` call these.
- `packages/mcp-server/src/loop-replay-fast.ts`: `takeSnapshot`, `replayFromSnapshot`, `briefReplayFindings`, type `ReplaySnapshot`.
- `packages/mcp-server/src/loop-replay-trace.ts`: `replayTrace`, `checkCheckpoint`, `digestOfState`, `loopReplayFromEnv`, `REPLAY_PAGE_DEFAULT`, `REPLAY_PAGE_MAX`, and replay/checkpoint types.
- `packages/mcp-server/src/loop-replay-uniform.ts`: `replayGraphUniform`, types `ReplayVerdict`, `FrontierSets`, `FrontierDiff`, `EnvelopeReplay`, `F1StreamReplay`, `UniformReplayResult`.
- `packages/mcp-server/src/loop-retention.ts`: `verifyRetentionArchive`, `planRetention`, `applySweepUnderGuard`, `projectGrowth`, `renderGrowthHealthSection`, `LEDGER_TTL`, and retention/growth types.
- `packages/mcp-server/src/loop-retry-policy.ts`: `retryDecision`, default constants, and retry types.
- `packages/mcp-server/src/loop-standby-proofs.ts`: `proofFirehosePaused`, `proofRecallDegraded`, `renderHealthHeadline`, `proofHealthSurface`, `runStandbyProofs`, and proof types.
- `packages/mcp-server/src/loop-state-as-of.ts`: `parseCut`, `stampedTransitions`, `eventsInCut`, `stateAsOf`, `diffStates`, `assembleAsOf`, and as-of types. `loop-phase-checkpoint.ts` uses its `AsOfEvent`, `NodeState`, `StateAsOf` types.
- `packages/mcp-server/src/loop-state-schema.ts`: `checkSchemaVersion`, `migrateV1ToV2`, `SchemaVersionError`, `CURRENT_STATE_SCHEMA`, `STATE_SCHEMA_V2`, `CURRENT_STATE_SCHEMA_MAJOR`, and v1/v2 types.

## Contracts (invariants and failure behaviour the code enforces)

- `batchGateTransitions` in `loop-notary.ts` returns only batches ending at `verify`/`ship`; trailing non-gate transitions are omitted, empty input returns `[]`, and `gateBatchRoot` throws on an empty batch. Leaves are sorted by extracted `seq`, then leaf string, before hashing.
- `computeLoopOpsDigest` in `loop-ops-receipts.ts` returns `no-data` when `nightsPresent === 0`, `attention` when failures, missed hours, or absent nights exist, otherwise `pass`.
- `buildSnapshotNote` in `loop-phase-checkpoint.ts` returns `null` for no reflected transition, zero nodes, more than `SNAPSHOT_MAX_NODES` nodes, or a `SnapshotError` from `snapshotState`; other errors propagate. `parseSnapshotNote` returns `null` for mismatched action/graph, non-string snapshot, `SnapshotError`, or unparsable snapshot JSON. `resumeFrom` applies only `seq > cursor`, first duplicate wins, and caps collected gaps at `RESUME_GAPS_MAX` entries while setting `complete` from whether any gap was collected.
- `snapshotState` and `restoreSnapshot` in `loop-phase-snapshot.ts` validate through Zod schemas and throw `SnapshotError` on invalid input, unparsable JSON, non-string payload, wrong version, or invalid fields.
- `PHASE_TRANSITIONS` in `loop-phase-states.ts` has no self-loops and `PHASE_AUDITED: []`; `transitionError` returns `null` only when the target is in the allowed list.
- `readySet` and `findCycle` in `loop-phase-scheduler.ts` ignore empty/non-string node ids, duplicate ids/edges, and edges to unknown nodes; `findCycle` returns `null` for empty or acyclic graphs.
- `instantiateTemplate` in `loop-phase-templates.ts` throws `TemplateError` for unknown name, version mismatch, or missing/empty/non-string required input, and returns copied `steps` and only declared inputs.
- `phaseSpan` in `loop-phase-trace.ts` derives `traceId` from `graphId` and `spanId` from `graphId|nodeId|phase|attempt`; non-empty string `error` adds `errorType` to the span and attrs.
- `enrichNodeMetadata` in `loop-projection.ts` filters to transitions matching `node_id` and, when `node.graphId` is non-empty, `graph_id`; `reworkCount` is always present, other metadata fields are omitted when their source values are absent.
- `pstackToLoopTransition` in `loop-pstack.ts` throws on an unmapped host state, while `recordPstackLoopEvent` returns a typed refusal for the same condition. `validateHostedOrigin` refuses non-`swarm`/`pstack` origins; `parseHostedActor` returns `null` for missing colon, unknown origin, or empty value.
- `buildRecallPack` in `loop-recall.ts` calls each source once with the same query object shape, sorts prior nodes descending by `similarity` on a copy, filters lessons by `phase`, and filters patterns by `kind`.
- `getRecallPackCached` in `loop-recall-cache.ts` serves a hit only when global version, caller version, and graph version still match; a builder throw caches nothing, and a generation change during build prevents caching the returned pack.
- `recoverFromFailure` in `loop-recovery.ts` calls `apply` before `buildPack`, returns `{ recovered: false }` on any dep throw, and does not call `buildPack` when `apply` throws because the throw exits the block.
- `replayGraph` in `loop-replay.ts` sorts by `seq`, keeps the first duplicate, computes gaps over `[0..max]`, and applies only the contiguous prefix starting at `seq 0`. `replayFromSnapshot` in `loop-replay-fast.ts` uses the same duplicate/gap-prefix rule after `snapshot.lastSeq`; `takeSnapshot` copies and freezes `nodeState`, `gaps`, and the snapshot object.
- `replayTrace` in `loop-replay-trace.ts` sorts by `seq`, keeps the first duplicate as a finding, applies steps across gaps, records gap/duplicate/from-mismatch/illegal findings, and sets `clean` only when `findings` is empty.
- `replayGraphUniform` in `loop-replay-uniform.ts` folds envelope and each F1 table separately, counts tee markers without folding them, and maps diffs to `differs`, gaps/refused rows to `partial`, otherwise `matches`; an empty stream set yields overall `partial`.
- `verifyRetentionArchive` in `loop-retention.ts` reports `missing` or `root` findings per anchored hour and sets `ok` only when there are none. `planRetention` proposes `set-ttl` only when verification passes and every expiring day is in `verifiedDays`; the restart step is always `owner-window`.
- `retryDecision` in `loop-retry-policy.ts` escalates for non-integer or negative `attempt`, or `attempt >= maxAttempts`; otherwise it returns a capped exponential delay scaled by jitter, using `rand` or `Math.random`.
- `runStandbyProofs` in `loop-standby-proofs.ts` stops after the first proof with `ok: false`, proof throw, or consumer throw, and returns `aborted: true` with `abortedBy` set.
- `parseCut` in `loop-state-as-of.ts` requires exactly one of `as_of`/`as_of_seq`, rejects future or malformed timestamps and negative/non-safe-integer seq values. `assembleAsOf` refuses truncated fetches and refuses timestamp cuts when any fetched event has `ingested_ms === null`.
- `checkSchemaVersion` and `migrateV1ToV2` in `loop-state-schema.ts` throw `SchemaVersionError` for unparsable versions, unknown majors, non-object state, missing version, or malformed v1/v2 fields; v2 input to `migrateV1ToV2` returns a fresh copy with the same values.

## Connections (what it depends on)

- `loop-notary.ts` imports `bytesToHex` and `merkleRoot` from `@​substrate/ledger`, and loop event types from `loop-event.ts`.
- `loop-phase-checkpoint.ts` imports `createHash` from `node:crypto`, snapshot functions from `loop-phase-snapshot.ts`, and types from `loop-state-as-of.ts`.
- `loop-phase-snapshot.ts` and `loop-state-schema.ts` import `z` from `zod`.
- `loop-replay-trace.ts` imports `createHash` from `node:crypto` and phase-state helpers from `loop-phase-states.ts`.
- `loop-projection.ts` imports `TERMINAL_STATES` from `../../graph/src/frontier.ts`, phase data from `loop-event.ts`, and graph types from `loop-graph.ts`.
- `loop-replay-uniform.ts` imports `frontier` from `../../graph/src/frontier.ts`, projection/extraction helpers from `loop-graph-query.ts`, and replay helpers from `loop-replay.ts`.
- `loop-state-as-of.ts` imports `projectLoopTransitions` from `loop-graph.ts`, `transitionEventsFromLedger` from `loop-graph-query.ts`, `ISO_INSTANT` from `memory-time-travel.ts`, and `ParseOutcome` from `repo-scope.ts`.
- `loop-standby-proofs.ts` imports `buildRecallPack` from `loop-recall.ts` and `ingestFirehose` plus firehose types from `loop-firehose.ts`.
- `loop-replay-fast.ts` imports replay types/helpers from `loop-replay.ts`; its `briefReplayFindings` and the `replayFindings`/`scheduledReplayFindings` functions in `loop-replay.ts` write to `process.stderr` on caught errors.

## Review notes (what to check when it changes)

- Check ordering changes against the total orders used for leaves, transitions, frontier sets, replay steps, findings, and F1 tables, because several outputs sort explicitly.
- Check gap handling separately in `loop-replay.ts`, `loop-replay-fast.ts`, `loop-replay-trace.ts`, and `loop-phase-checkpoint.ts`: they differ on whether later events are applied, listed, or only counted.
- Check throw-versus-null-versus-refusal changes per function, especially snapshot restore, template instantiation, pstack mapping, schema migration, retry decisions, and standby proofs.
- Check cache changes in `loop-recall-cache.ts` against all invalidation forms: no argument, string graph/opaque key, object with `kind`, and object without `kind`.
- Check any change to phase vocabularies or transition tables against `loop-phase-states.ts`, `loop-pstack.ts`, `loop-projection.ts`, and `loop-replay-trace.ts`, which each encode phase order or legality separately.
- Where files were shown with redacted expressions, do not infer the redacted values or the behaviour depending only on them.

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

- `packages/mcp-server/src/loop-notary.ts`
- `packages/mcp-server/src/loop-ops-receipts.ts`
- `packages/mcp-server/src/loop-phase-checkpoint.ts`
- `packages/mcp-server/src/loop-phase-scheduler.ts`
- `packages/mcp-server/src/loop-phase-snapshot.ts`
- `packages/mcp-server/src/loop-phase-states.ts`
- `packages/mcp-server/src/loop-phase-templates.ts`
- `packages/mcp-server/src/loop-phase-trace.ts`
- `packages/mcp-server/src/loop-projection.ts`
- `packages/mcp-server/src/loop-pstack.ts`
- `packages/mcp-server/src/loop-recall-cache.ts`
- `packages/mcp-server/src/loop-recall.ts`
- `packages/mcp-server/src/loop-recovery.ts`
- `packages/mcp-server/src/loop-replay-fast.ts`
- `packages/mcp-server/src/loop-replay-trace.ts`
- `packages/mcp-server/src/loop-replay-uniform.ts`
- `packages/mcp-server/src/loop-replay.ts`
- `packages/mcp-server/src/loop-retention.ts`
- `packages/mcp-server/src/loop-retry-policy.ts`
- `packages/mcp-server/src/loop-standby-proofs.ts`
- `packages/mcp-server/src/loop-state-as-of.ts`
- `packages/mcp-server/src/loop-state-schema.ts`
