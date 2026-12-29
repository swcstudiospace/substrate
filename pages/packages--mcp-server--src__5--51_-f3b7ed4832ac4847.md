<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/51)","sourcesHash":"38bf3a5ab2aac114412d234cc2e86ba56d968e2306261e1dc559eff44004cf99","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts","packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/claude-mem-governance.ts"]} -->
# packages/mcp-server/src (5/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements recall canaries, capability routing, memory capsules, CDC relaying, chain bridging, checkpoint verification, and claude-mem serving filters.

## Interface

- `packages/mcp-server/src/canary-golden-set.ts` exports `GOLDEN_SET_MAX_BYTES`, `GOLDEN_SET_MAX_ROWS`, `GOLDEN_SET_MAX_IDS`, `GoldenSet`, `parseGoldenSet`, and `loadGoldenSet`.
- `packages/mcp-server/src/canary-golden.ts` exports `RECALL_ALERT_SUBJECT`, `CANARY_TOP_K`, `CanaryPlane`, `CanaryGoldenRow`, `CanaryPlanePort`, `CanaryAlertPort`, `CanaryPorts`, `PlaneAnswer`, `CanaryRegression`, `CanaryAlertOutcome`, `CanaryRunOutcome`, `parseCanaryGoldenFlag`, `compareCanary`, `runCanary`, and `startCanaryTimer`; `runCanary` calls `parityByIntent` from `packages/mcp-server/src/canary-parity.ts` and `publishRecallAlert` internally.
- `packages/mcp-server/src/canary-parity.ts` exports `IntentParity` and `parityByIntent`.
- `packages/mcp-server/src/capability-routing.ts` exports `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, and `claimVerdict`.
- `packages/mcp-server/src/capsule.ts` exports `CAPSULE_VERSION`, `CAPSULE_SCHEMA`, `MAX_CAPSULE_BYTES`, `MAX_CAPSULE_RECORDS`, `CAPSULE_EXPORT_ACTION`, `CAPSULE_REDACT_ACTION`, `CapsuleRule`, `CapsuleError`, `CapsuleEntry`, `CapsuleManifest`, `CapsuleOutput`, `ImportedCapsule`, `ImportResult`, `ExportOptions`, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `RedactedCapsule`, `tombstoneCapsule`, `CapsuleExportPayload`, `CapsuleRedactPayload`, `CapsuleEventPayload`, `CapsuleEventDraft`, `parseCapsuleExportPayload`, `parseCapsuleRedactPayload`, `buildCapsuleExportEvent`, `capsuleExportEvent`, `buildCapsuleRedactEvent`, and `capsuleRedactEvent`.
- `packages/mcp-server/src/cdc-relay.ts` exports `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, and `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts` exports `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, and `publishJetStream`.
- `packages/mcp-server/src/chain-bridge.ts` exports subject and interval constants, `AnchorEvent`, `parseAnchorLine`, `soonSlotDedupeKey`, `anchorDedupeKey`, `isoZ`, payload builders, `shouldEmitSlot`, `HealthTransition`, `PendingHealthTransition`, `SoonHealthSnapshot`, `emptySoonHealthSnapshot`, `SoonHealthTracker`, `journalScanSince`, `BridgeState`, `emptyBridgeState`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcherDeps`, `AnchorDispatcher`, `ChainBridgeCoreDeps`, and `ChainBridgeCore`; `packages/mcp-server/src/chain-bridge-run.ts` is a top-level entry point that constructs `ChainBridgeCore` and drives timers, journal following, RPC polling, and shutdown handlers.
- `packages/mcp-server/src/checkpoint-verify.ts` exports `CHECKPOINT_VERIFY_STATUSES`, `CheckpointVerifyStatus`, `DEFAULT_ANCHOR_LAG_MS`, `DEFAULT_MAX_LEAVES`, `CheckpointVerifyError`, record/read/config/deps/evidence/result types, `verifyCheckpoint`, and `verifyEventAnchor`.
- `packages/mcp-server/src/claude-mem-governance.ts` exports `CLAUDE_MEM_WITHHELD_IDS_ENV`, `parseClaudeMemWithheldIds`, `ClaudeMemGovernance`, `claudeMemProjectScope`, and `filterClaudeMemItemsForServing`.

## Contracts

- `parseGoldenSet` and `loadGoldenSet` in `packages/mcp-server/src/canary-golden-set.ts` return `null` for missing, non-file, oversize, non-JSON, or shape-invalid input; rows require trimmed non-empty queries, at least one known plane, bounded id lists, and `surface` when any row expects `anda`.
- `compareCanary` in `packages/mcp-server/src/canary-golden.ts` slices each answer to `k`, treats an absent query row as missing all expected ids, skips `unavailable` planes, and preserves `PARITY_STORES` then golden order; `runCanary` returns `skipped` when disabled, sweeps planes concurrently, and publishes an alert only when regressions exist; `sweepPlane` returns `unavailable` on rejection, timeout via `withDeadline`, or non-string id lists.
- `parityByIntent` in `packages/mcp-server/src/canary-parity.ts` omits unlabelled rows, unavailable planes, and planes with zero expected ids for the intent, and computes `hits / total` after slicing to `k`.
- `parseCapabilityRegistry` and `requirementsOf` in `packages/mcp-server/src/capability-routing.ts` return `ParseOutcome` failures instead of skipping invalid entries; `missingCapabilities`, `routeFor`, and `claimVerdict` treat an undefined profile as lacking all requirements.
- `exportCapsule` in `packages/mcp-server/src/capsule.ts` throws `CapsuleError` for empty, oversize, duplicate-id, malformed, or hash-mismatched records and sorts entries by `id`; `readCapsule` checks byte size, manifest canonical form, `records_sha256`, count, per-line canonical form, ascending ids, record hashes, and Merkle root; `importCapsule` returns `{ ok: false, error }` for `CapsuleError` and rethrows other errors; `tombstoneCapsule` throws for unknown ids or empty id lists and replaces records with `{ id, content_hash, tombstone }`.
- `topicForSubject` in `packages/mcp-server/src/cdc-relay.ts` throws `CdcSubjectError` unless the subject is `fabric.<​table>.<​op>` with lowercase token characters; `redpandaPublisher` throws `CdcPublishError` when the plane result is not `ok`; `dedupingConsumer` stores dedupe keys in a bounded set and refreshes key position on duplicate hits.
- `publishJetStream` in `packages/mcp-server/src/chain-bridge-publisher.ts` returns `null` on wire-unsafe subject or dedupe key, socket error, timeout, broker error, buffer overflow, or a PUBACK without string `stream` and numeric `seq`; `resolveEndpoint` caches only a successfully parsed endpoint.
- `SoonHealthTracker`, `AnchorDispatcher`, and `ChainBridgeCore` in `packages/mcp-server/src/chain-bridge.ts` enforce bounded pending health, held anchors, slot advance, seen-signature pruning, serial anchor enqueueing, deferred follow events during scan batches, and blocking later anchors behind the earliest failed anchor until retry succeeds or `skipFailed` is called.
- `verifyCheckpoint` and `verifyEventAnchor` in `packages/mcp-server/src/checkpoint-verify.ts` throw `CheckpointVerifyError` for invalid refs, invalid config, not-found, not-a-checkpoint, or ref mismatch; other outcomes are returned as one of `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch`, with dependency throws mapped to `unverified`.
- `filterClaudeMemItemsForServing` in `packages/mcp-server/src/claude-mem-governance.ts` returns `[]` when `withholdingBroken` is true, drops withheld ids first, then applies governed-scope authorization, unregistered `agent:` scope matching, or the project-name surface check.

## Connections

- `packages/mcp-server/src/canary-golden-set.ts` depends on `node:fs`, `PARITY_STORES` from `packages/mcp-server/src/anda/reliability.ts`, and intent and canary types.
- `packages/mcp-server/src/canary-golden.ts` depends on `withDeadline`, `envFlag`, parity types, and `NatsPlane` publish; `packages/mcp-server/src/canary-parity.ts` depends on reliability and canary types.
- `packages/mcp-server/src/capsule.ts` depends on `@​substrate/ledger`, `canonicalJson` from `packages/mcp-server/src/event.ts`, memory record and policy helpers, and shared types, and uses `Bun.CryptoHasher` in `sha256Bytes`.
- `packages/mcp-server/src/cdc-relay.ts` depends on outbox `Publish` and Redpanda plane types.
- `packages/mcp-server/src/chain-bridge-publisher.ts` depends on `node:crypto`, `node:net`, and `node:tls`; `packages/mcp-server/src/chain-bridge-run.ts` depends on `node:child_process`, `node:fs`, `node:string_decoder`, `node:path`, `packages/mcp-server/src/chain-bridge.ts`, and `packages/mcp-server/src/chain-bridge-publisher.ts`.
- `packages/mcp-server/src/checkpoint-verify.ts` depends on `@​substrate/ledger`, `eventHash`, Greptime anchor types, anchor-quorum and EVM types, `redact`, and session-event parsing.
- `packages/mcp-server/src/claude-mem-governance.ts` depends on memory-scope authorization, claude-mem item types, `ParseOutcome`, and surface types.

## Review notes

- Check limit changes in `packages/mcp-server/src/canary-golden-set.ts`, `packages/mcp-server/src/capability-routing.ts`, `packages/mcp-server/src/capsule.ts`, and `packages/mcp-server/src/chain-bridge.ts` against all validation, slicing, and persistence paths that use them.
- Check that plane, intent, surface, token, id, hash, and timestamp validators still reject unknown keys, empty strings, oversize values, and non-canonical forms where the code requires them.
- Check ordering changes: capsule id sort, canary plane and row order, `routeFor` partial sort, anchor batch reservation, health queue flushing, and `eventsAfterCursor` fallback.
- Check failure mapping: `null` returns in golden-set loading, `ParseOutcome` failures in capability and withheld-id parsing, `CapsuleError` throws versus `importCapsule` results, `unavailable` in canary sweeps, `CdcPublishError` in relay publishing, `null` in `publishJetStream`, and `unverified` versus `mismatch` in checkpoint verification.
- Check dedupe and idempotency inputs: capsule digests, CDC dedupe keys and entity keys, chain-bridge slot, anchor, health, and heartbeat keys, and canary alert `runId` usage.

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
