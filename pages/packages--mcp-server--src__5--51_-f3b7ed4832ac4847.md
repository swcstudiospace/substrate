<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/51)","sourcesHash":"dbd2eea9b260286ec293d8439d3deb1b029da585211455d3e4936bda667b4e68","sourceSha":"6503ecdd88a991ddaba7df0c434dcaee0e32dcd9","sources":["packages/mcp-server/src/canary-golden-ports.ts","packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts","packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/claude-mem-governance.ts"]} -->
# packages/mcp-server/src (5/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements recall canary scoring, capability routing, deterministic memory capsules, a CDC relay, a chain bridge, checkpoint verification, and claude-mem serving filters.

## Interface

- `packages/mcp-server/src/canary-golden.ts`: exports `RECALL_ALERT_SUBJECT`, `CANARY_TOP_K`, `CanaryPlane`, `CanaryGoldenRow`, `CanaryPlanePort`, `CanaryAlertPort`, `CanaryPorts`, `PlaneAnswer`, `CanaryRegression`, `CanaryAlertOutcome`, `CanaryRunOutcome`, `parseCanaryGoldenFlag`, `compareCanary`, `runCanary`, and `startCanaryTimer`.
- `packages/mcp-server/src/canary-golden-ports.ts`: exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, `GoldenCanaryInput`, `GoldenCanaryOutcome`, `runGoldenCanary`, `CANARY_INTERVAL_MS`, and `CANARY_PLANE_DEADLINE_MS`; `runGoldenCanary` calls `runCanary`.
- `packages/mcp-server/src/canary-golden-set.ts`: exports `GOLDEN_SET_MAX_BYTES`, `GOLDEN_SET_MAX_ROWS`, `GOLDEN_SET_MAX_IDS`, `GoldenSet`, `parseGoldenSet`, and `loadGoldenSet`.
- `packages/mcp-server/src/canary-parity.ts`: exports `IntentParity` and `parityByIntent`, called by `runCanary`.
- `packages/mcp-server/src/capability-routing.ts`: exports `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, and `claimVerdict`.
- `packages/mcp-server/src/capsule.ts`: exports `CAPSULE_VERSION`, `CAPSULE_SCHEMA`, `MAX_CAPSULE_BYTES`, `MAX_CAPSULE_RECORDS`, `CAPSULE_EXPORT_ACTION`, `CAPSULE_REDACT_ACTION`, `CapsuleRule`, `CapsuleError`, `CapsuleEntry`, `CapsuleManifest`, `CapsuleOutput`, `ImportedCapsule`, `ImportResult`, `ExportOptions`, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `RedactedCapsule`, `tombstoneCapsule`, `CapsuleExportPayload`, `CapsuleRedactPayload`, `CapsuleEventPayload`, `CapsuleEventDraft`, `parseCapsuleExportPayload`, `parseCapsuleRedactPayload`, `buildCapsuleExportEvent`, `capsuleExportEvent`, `buildCapsuleRedactEvent`, and `capsuleRedactEvent`.
- `packages/mcp-server/src/cdc-relay.ts`: exports `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, and `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts`: exports `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, and `publishJetStream`.
- `packages/mcp-server/src/chain-bridge.ts`: exports subject and timing constants, `AnchorEvent`, `parseAnchorLine`, `soonSlotDedupeKey`, `anchorDedupeKey`, `isoZ`, payload builders, `shouldEmitSlot`, `HealthTransition`, `PendingHealthTransition`, `SoonHealthSnapshot`, `emptySoonHealthSnapshot`, `SoonHealthTracker`, `journalScanSince`, `BridgeState`, `emptyBridgeState`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcherDeps`, `AnchorDispatcher`, `ChainBridgeCoreDeps`, and `ChainBridgeCore`.
- `packages/mcp-server/src/chain-bridge-run.ts`: exports nothing in the shown source; it wires `ChainBridgeCore`, `resolveEndpoint`, and `publishJetStream` to timers, journal following, RPC polling, and signal handlers.
- `packages/mcp-server/src/checkpoint-verify.ts`: exports `CHECKPOINT_VERIFY_STATUSES`, `CheckpointVerifyStatus`, `DEFAULT_ANCHOR_LAG_MS`, `DEFAULT_MAX_LEAVES`, `CheckpointVerifyErrorCode`, `CheckpointVerifyError`, `CheckpointEventRecord`, `HourLeafRead`, `AnchorTransactionRead`, `CheckpointVerifyConfig`, `CheckpointVerifyDeps`, `CheckpointEvidence`, `AnchorChains`, `ZkStatus`, `ZkEvidence`, `SoonChainEvidence`, `CheckpointVerifyResult`, `verifyCheckpoint`, `EventAnchorResult`, and `verifyEventAnchor`.
- `packages/mcp-server/src/claude-mem-governance.ts`: exports `CLAUDE_MEM_WITHHELD_IDS_ENV`, `parseClaudeMemWithheldIds`, `ClaudeMemGovernance`, `claudeMemProjectScope`, and `filterClaudeMemItemsForServing`.

## Contracts

`runGoldenCanary` returns `skipped/off` when disabled and `skipped/no-golden-set` for a null file or null load, otherwise forwards `runCanary` outcomes and swallows `onParity` rejections. `runCanary` returns `skipped/off` without sweeping when disabled, sweeps anda, hindsight, and lightrag concurrently, treats rejection, malformed ids, or deadline expiry in `sweepPlane` as `unavailable`, and publishes one alert only when regressions exist. `compareCanary` uses `PARITY_STORES` order, golden order, only the first `k` ids, and the first answer per query. `parityByIntent` excludes unlabelled rows, unavailable planes, and planes with zero expected ids.

`parseGoldenSet` returns `null` for non-records, empty or oversized row sets, invalid queries, unknown planes, empty id lists, oversized ids, invalid intents, or anda expectations without a surface. `loadGoldenSet` returns `null` for non-files, oversized files, unreadable files, and invalid JSON. `parseCapabilityRegistry` and `requirementsOf` return `ParseOutcome` failures for invalid JSON, unknown surfaces, extra keys, invalid tokens, and size excesses; `missingCapabilities` treats an undefined profile as missing every requirement, `routeFor` omits guest surfaces from `undeclared`, and `claimVerdict` passes empty requirements.

`exportCapsule` throws `CapsuleError` for empty, oversized, duplicate-id, malformed, or hash-mismatched records, sorts by `id`, and seals canonical JSON. `importCapsule` returns `{ok:false,error}` for `CapsuleError` from size, UTF-8, JSON, canonical-form, order, count, records digest, record hash, or Merkle root checks. `tombstoneCapsule` throws for invalid capsules, empty or unknown ids, invalid reasons, or a changed root. Capsule payload parsers reject unknown keys, and redact payloads require differing digests.

`topicForSubject` throws `CdcSubjectError` unless the subject has at least three lowercase tokens starting with `fabric`; `redpandaPublisher` throws `CdcPublishError` for non-ok publish results. `keyForPayload` prefers `graph_id:node_id`, then `entityId`, `id`, `entity_id`, `lease_id`, `node_id`, then the subject. `dedupingConsumer` drops already-seen dedupe keys and evicts the oldest beyond capacity.

`publishJetStream` resolves `null` for wire-unsafe subjects or dedupe keys, timeouts, socket errors, broker errors, oversized buffers, and invalid acks; `endpointFromUrl` accepts only `nats:`, `nats+tls:`, and `tls:`. `parseBridgeState` returns an empty state for invalid JSON or non-objects and drops invalid signatures, wire-unsafe dedupe keys, and out-of-range numeric fields. `AnchorDispatcher` serializes publishes, defers during batches, holds later anchors behind a failed anchor up to `MAX_HELD_ANCHORS`, and `skipFailed` clears that block. `ChainBridgeCore.pollSoon` suppresses slot emission while health is down or pending, or for regressed slots.

`verifyCheckpoint` and `verifyEventAnchor` throw `CheckpointVerifyError` for invalid refs, invalid config, missing events, non-checkpoint events, or ref mismatches; dependency failures produce `unverified`, hash or chain disagreements produce `mismatch`, and closed hours without rows produce `pending` or `unanchored` by lag. `filterClaudeMemItemsForServing` returns `[]` when withholding is broken, drops withheld ids, applies `authorizeMemoryScope` for governed scopes, and restricts ungoverned `agent:` scopes to the matching caller.

## Connections

`packages/mcp-server/src/canary-golden-ports.ts` depends on `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/canary-golden.ts`, `packages/mcp-server/src/canary-parity.ts`, `packages/mcp-server/src/canary-golden-set.ts`, `packages/mcp-server/src/planes/hindsight.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/canary-golden.ts` depends on `packages/mcp-server/src/docs-freshness.ts`, `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/anda/reliability.ts`, `packages/mcp-server/src/brief-recall-intent.ts`, `packages/mcp-server/src/canary-parity.ts`, and `packages/mcp-server/src/planes/nats.ts`. `packages/mcp-server/src/capsule.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/memory-record.ts`, `packages/mcp-server/src/memory-policy.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/cdc-relay.ts` depends on `packages/mcp-server/src/fabric-outbox.ts` and `packages/mcp-server/src/planes/redpanda.ts`. `packages/mcp-server/src/chain-bridge-run.ts` depends on `packages/mcp-server/src/chain-bridge.ts` and `packages/mcp-server/src/chain-bridge-publisher.ts`. `packages/mcp-server/src/checkpoint-verify.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/anchor-quorum.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/session-events.ts`, and `packages/mcp-server/src/types.ts`.

## Review notes

Check canary changes against golden-set limits, first-`k` slicing, unavailable-plane handling, and alert outcomes. Check capsule changes against canonical encoding, hash and root verification, strict key sets, and size limits. Check CDC and chain-bridge changes against ordering, dedupe-key derivation, failed-anchor holding, persisted-state restoration, and health-queue bounds. Check checkpoint changes to keep dependency failures distinct from `mismatch`, and governance changes to preserve fail-closed withholding and trimmed comparisons.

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

- `packages/mcp-server/src/canary-golden-ports.ts`
- `packages/mcp-server/src/canary-golden-set.ts`
- `packages/mcp-server/src/canary-golden.ts`
- `packages/mcp-server/src/canary-parity.ts`
- `packages/mcp-server/src/capability-routing.ts`
- `packages/mcp-server/src/capsule.ts`
- `packages/mcp-server/src/cdc-relay.ts`
- `packages/mcp-server/src/chain-bridge-publisher.ts`
- `packages/mcp-server/src/chain-bridge-run.ts`
- `packages/mcp-server/src/chain-bridge.ts`
- `packages/mcp-server/src/checkpoint-verify.ts`
- `packages/mcp-server/src/claude-mem-governance.ts`
