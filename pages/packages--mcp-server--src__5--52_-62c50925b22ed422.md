<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/52)","sourcesHash":"dbd2eea9b260286ec293d8439d3deb1b029da585211455d3e4936bda667b4e68","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/canary-golden-ports.ts","packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts","packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/claude-mem-governance.ts"]} -->
# packages/mcp-server/src (5/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice implements recall-canary checks, capability routing, deterministic memory capsules, CDC and chain-bridge publishing, checkpoint-anchor verification, and claude-mem serving filters in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/canary-golden-ports.ts` exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, `runGoldenCanary`, `CANARY_INTERVAL_MS`, and `CANARY_PLANE_DEADLINE_MS`; `runGoldenCanary` calls `runCanary` from `packages/mcp-server/src/canary-golden.ts`.
- `packages/mcp-server/src/canary-golden-set.ts` exports `parseGoldenSet`, `loadGoldenSet`, and limits `GOLDEN_SET_MAX_BYTES`, `GOLDEN_SET_MAX_ROWS`, and `GOLDEN_SET_MAX_IDS`.
- `packages/mcp-server/src/canary-golden.ts` exports `parseCanaryGoldenFlag`, `compareCanary`, `runCanary`, `startCanaryTimer`, `RECALL_ALERT_SUBJECT`, and `CANARY_TOP_K`; `packages/mcp-server/src/canary-parity.ts` exports `parityByIntent`, called by `runCanary`.
- `packages/mcp-server/src/capability-routing.ts` exports `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `routeFor`, and `claimVerdict`.
- `packages/mcp-server/src/capsule.ts` exports `CapsuleError`, `parseCapsuleRecord`, `isTombstone`, `exportCapsule`, `importCapsule`, `tombstoneCapsule`, `sha256Bytes`, payload parsers, and event builders `buildCapsuleExportEvent`, `capsuleExportEvent`, `buildCapsuleRedactEvent`, and `capsuleRedactEvent`.
- `packages/mcp-server/src/cdc-relay.ts` exports `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, `CdcSubjectError`, and `CdcPublishError`.
- `packages/mcp-server/src/chain-bridge-publisher.ts` exports `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, and `publishJetStream`; `packages/mcp-server/src/chain-bridge.ts` exports payload builders, `parseAnchorLine`, `parseBridgeState`, `eventsAfterCursor`, `SoonHealthTracker`, `AnchorDispatcher`, and `ChainBridgeCore`, wired by executable `packages/mcp-server/src/chain-bridge-run.ts`.
- `packages/mcp-server/src/checkpoint-verify.ts` exports `verifyCheckpoint`, `verifyEventAnchor`, and `CheckpointVerifyError`; `packages/mcp-server/src/claude-mem-governance.ts` exports `parseClaudeMemWithheldIds`, `claudeMemProjectScope`, and `filterClaudeMemItemsForServing`.

## Contracts

- Canary runs return `skipped` when disabled, when `goldenFile` is null, or when `load` returns null; a plane port that throws, returns non-string ids, or misses its deadline becomes `unavailable` and yields no regressions for that plane. `runCanary` publishes an alert only when `regressions.length > 0`, and `publishRecallAlert` maps publish results to `published`, `skipped`, `failed`, or `unwired` without throwing.
- `parseGoldenSet` returns null for non-object input, empty or over-limit rows, empty or over-limit id lists, unknown planes, invalid intents, or a missing surface when any row expects `anda`; `loadGoldenSet` also returns null for missing, non-file, oversized, or unparsable files.
- `parseCapabilityRegistry` and `requirementsOf` return `{ok:false, problem}` for invalid JSON, unknown surfaces, unknown fields, or token/count violations; registry capabilities and requirements are deduplicated and sorted. `routeFor` separates eligible, partial, and undeclared surfaces, excluding undeclared guest surfaces from `undeclared`.
- `exportCapsule` throws `CapsuleError` for empty, duplicate, oversized, malformed, or hash-mismatched records; `importCapsule` returns `{ok:false, error}` for `CapsuleError` and rethrows other errors. `tombstoneCapsule` throws for unknown ids, invalid reasons, or a changed Merkle root, and skips already-tombstoned entries.
- `topicForSubject` throws `CdcSubjectError` unless the subject has at least three dot-separated tokens starting with `fabric`; `redpandaPublisher` throws `CdcPublishError` when the plane result is not ok. `publishJetStream` resolves null on unsafe subject/dedupe input, socket errors, timeouts, oversized buffers, broker errors, or malformed acks.
- `verifyCheckpoint` and `verifyEventAnchor` throw `CheckpointVerifyError` for invalid refs, invalid config, missing events, non-checkpoint events, or ref mismatches; other outcomes are returned as `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch`.
- `filterClaudeMemItemsForServing` returns an empty array when `withholdingBroken` is true, drops withheld ids, and otherwise applies governed-scope authorization, unregistered `agent:` scope matching, or the surface-name project rule in that order.

## Connections

- Canary code depends on `packages/mcp-server/src/anda/port.ts`, `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/planes/nats.ts`, `packages/mcp-server/src/anda/reliability.ts`, `packages/mcp-server/src/brief-recall-intent.ts`, `packages/mcp-server/src/docs-freshness.ts`, and `packages/mcp-server/src/env-flag.ts`.
- `packages/mcp-server/src/capsule.ts` depends on `@​substrate/ledger` for `merkleRoot`, `bytesToHex`, and `hexToBytes`, and on `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/memory-record.ts`, `packages/mcp-server/src/memory-policy.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/cdc-relay.ts` depends on `packages/mcp-server/src/fabric-outbox.ts` and `packages/mcp-server/src/planes/redpanda.ts`; chain-bridge code uses `node:net`, `node:tls`, `node:crypto`, `node:child_process`, and `node:fs`.
- `packages/mcp-server/src/checkpoint-verify.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/anchor-quorum.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/session-events.ts`; `packages/mcp-server/src/claude-mem-governance.ts` depends on `packages/mcp-server/src/memory-scope.ts`, `packages/mcp-server/src/planes/claude-mem.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts`.

## Review notes

- Check canary changes for skip paths, deadline handling, first-occurrence deduplication in `compareCanary` and `hindsightPlanePort`, and parity exclusion of unavailable or empty planes.
- Check golden-set and capability changes against size, count, trimming, and sorting rules; reject paths must return null or `{ok:false}` rather than coerced values.
- Check capsule changes for canonical ordering, strict key sets, hash and root recomputation, and idempotent tombstoning; check CDC and chain-bridge changes for subject parsing, entity-key precedence, bounded dedupe/held queues, and persisted cursor handling.
- Check checkpoint changes for the distinction between thrown caller errors and returned verdicts, and claude-mem changes for withheld-id precedence and normalization of project and caller spellings.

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
