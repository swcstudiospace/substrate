<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/51)","sourcesHash":"1f14df838cf8dd5be765f2cf795e2cda35d05ec5b2a2f4ab54bf221015b8a590","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts","packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts"]} -->
# packages/mcp-server/src (5/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the recall canary and golden set, capability routing, memory capsules, CDC and chain bridging, checkpoint verification, ClickHouse migration checks, client registry reading, and cognition runtime switches in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/canary-golden-set.ts`: exports `GOLDEN_SET_MAX_BYTES`, `GOLDEN_SET_MAX_ROWS`, `GOLDEN_SET_MAX_IDS`, `GoldenSet`, `parseGoldenSet`, and `loadGoldenSet`.
- `packages/mcp-server/src/canary-golden.ts`: exports `RECALL_ALERT_SUBJECT`, `CANARY_TOP_K`, `CanaryPlane`, `CanaryGoldenRow`, `CanaryPlanePort`, `CanaryAlertPort`, `CanaryPorts`, `PlaneAnswer`, `CanaryRegression`, `CanaryAlertOutcome`, `CanaryRunOutcome`, `parseCanaryGoldenFlag`, `compareCanary`, `runCanary`, and `startCanaryTimer`; `runCanary` calls `parityByIntent` from `packages/mcp-server/src/canary-parity.ts`.
- `packages/mcp-server/src/canary-parity.ts`: exports `IntentParity` and `parityByIntent`.
- `packages/mcp-server/src/capability-routing.ts`: exports `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, and `claimVerdict`.
- `packages/mcp-server/src/capsule.ts`: exports `CAPSULE_VERSION`, `CAPSULE_SCHEMA`, `MAX_CAPSULE_BYTES`, `MAX_CAPSULE_RECORDS`, `CAPSULE_EXPORT_ACTION`, `CAPSULE_REDACT_ACTION`, `CapsuleRule`, `CapsuleError`, `CapsuleEntry`, `CapsuleManifest`, `CapsuleOutput`, `ImportedCapsule`, `ImportResult`, `ExportOptions`, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `RedactedCapsule`, `tombstoneCapsule`, `CapsuleExportPayload`, `CapsuleRedactPayload`, `CapsuleEventPayload`, `CapsuleEventDraft`, `parseCapsuleExportPayload`, `parseCapsuleRedactPayload`, `buildCapsuleExportEvent`, `capsuleExportEvent`, `buildCapsuleRedactEvent`, and `capsuleRedactEvent`.
- `packages/mcp-server/src/cdc-relay.ts`: exports `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, and re-exports `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts`: exports `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, and `publishJetStream`.
- `packages/mcp-server/src/chain-bridge.ts`: exports subjects and timing constants, payload builders, `parseAnchorLine`, `SoonHealthTracker`, `journalScanSince`, `BridgeState`, `emptyBridgeState`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcher`, `ChainBridgeCore`, and related types. `packages/mcp-server/src/chain-bridge-run.ts` is the executable wiring that instantiates `ChainBridgeCore`.
- `packages/mcp-server/src/checkpoint-verify.ts`: exports `CHECKPOINT_VERIFY_STATUSES`, `CheckpointVerifyStatus`, `DEFAULT_ANCHOR_LAG_MS`, `DEFAULT_MAX_LEAVES`, `CheckpointVerifyError`, dependency and result types, `verifyCheckpoint`, and `verifyEventAnchor`.
- `packages/mcp-server/src/clickhouse-migrations.ts`: exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, and `migrationProblem`.
- `packages/mcp-server/src/client-registry.ts`: exports `readClientSurfaces` and `registeredClients`.
- `packages/mcp-server/src/cognition-settings.ts`: exports `CognitionSettings` and `loadCognitionSettings`. `packages/mcp-server/src/cognition-runtime.ts`: exports `CognitionStats`, `CognitionDeps`, `CONSOLIDATION_WINDOW`, `CognitionRuntime`, and `anyCognition`.

## Contracts

- `parseGoldenSet` and `loadGoldenSet` return `null` for non-object input, wrong row counts, oversized files, invalid JSON, empty or oversized queries and ids, unknown planes, empty expected maps, invalid intents, and a missing `surface` when any row expects `anda`; string fields are trimmed in the code before length checks.
- `compareCanary` skips `unavailable` planes, slices each answer to `k`, treats a missing query answer as an empty set, and emits missing ids in golden order. `sweepPlane` in `packages/mcp-server/src/canary-golden.ts` returns `unavailable` on rejection, non-array or non-string ids, or deadline expiry. `runCanary` returns `skipped` without calling ports when disabled, and `startCanaryTimer` returns `null` when disabled.
- `parityByIntent` skips unlabelled rows, unavailable planes, and planes with zero total expected ids for an intent; `totalExpected` in the returned report is summed from per-plane totals.
- `parseCapabilityRegistry` and `requirementsOf` return `ParseOutcome` failures for invalid JSON, non-object registries, unknown surfaces, extra fields, invalid capability tokens, oversized lists, and invalid limits; capabilities and requirements are deduplicated and sorted. `routeFor` puts surfaces with no registry entry into `undeclared`, excluding guest surfaces from that list via `isGuestSurface`.
- `exportCapsule` throws `CapsuleError` for empty or oversized record sets, duplicate ids after sorting, invalid records, and oversized output. `importCapsule` converts `CapsuleError` from `readCapsule` into `{ ok: false, error }` and rethrows other errors. `readCapsule` checks byte size, manifest canonical form, `records_sha256`, trailing newline, line count, per-line canonical form, strictly ascending ids, record content hashes, and Merkle root. `tombstoneCapsule` throws on unknown ids, empty id lists, invalid reasons, and a changed root digest after sealing.
- `topicForSubject` throws `CdcSubjectError` unless the subject has at least three dot-separated tokens starting with `fabric` and matching the token pattern in the code. `redpandaPublisher` throws `CdcPublishError` when the publish result is not `ok`.
- `publishJetStream` returns `null` for wire-unsafe subjects or dedupe keys, timeouts, socket errors, broker errors, oversized buffers, malformed framing, credential-gate failure, and acks without string `stream` and numeric `seq`; it resolves a `PubAck` otherwise.
- `verifyCheckpoint` and `verifyEventAnchor` throw `CheckpointVerifyError` for invalid refs, invalid config, missing events, ref mismatches, and, for `verifyCheckpoint`, non-checkpoint payloads; other outcomes are returned as one of `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch`.
- `migrationProblem` returns a string for non-ascending or malformed ids, empty `up`/`down`, statements not matching its single-table pattern or containing `;`, down statements not undoing up statements, expand statements that do not only add, and contract drops of tables created earlier.
- `readClientSurfaces` returns `null` on read or parse failure, non-array `clients`, entries with non-string `surface` or `state`, and when no surfaces remain after filtering `not-installed` and `dormant*` states.
- `CognitionRuntime.consolidationRound` returns `null` when mode is `off` and returns the current round report after caught errors; `reinforcementDue` returns `[]` when disabled, when classes are null or empty, and after caught errors.

## Connections

- Canary files depend on `packages/mcp-server/src/anda/reliability.ts` for `PARITY_STORES`, `packages/mcp-server/src/brief-recall-intent.ts` for intents, `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/docs-freshness.ts` for `withDeadline`, and `packages/mcp-server/src/planes/nats.ts` types.
- `packages/mcp-server/src/capsule.ts` depends on `@​substrate/ledger` for Merkle functions, `packages/mcp-server/src/event.ts` for `canonicalJson`, `packages/mcp-server/src/memory-record.ts`, `packages/mcp-server/src/memory-policy.ts`, and `packages/mcp-server/src/types.ts`; it also uses the global `Bun.CryptoHasher` in `sha256Bytes`.
- `packages/mcp-server/src/cdc-relay.ts` depends on `packages/mcp-server/src/fabric-outbox.ts` and `packages/mcp-server/src/planes/redpanda.ts` types.
- Chain bridge files use `node:net`, `node:tls`, `node:crypto`, `node:child_process`, `node:fs`, `node:path`, and `node:string_decoder`; `packages/mcp-server/src/chain-bridge-run.ts` calls `journalctl`, fetches the SOON RPC URL, and reads process environment variables shown in the source.
- `packages/mcp-server/src/checkpoint-verify.ts` depends on `@​substrate/ledger`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/anchor-quorum.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/session-events.ts`, and `packages/mcp-server/src/types.ts` through injected `CheckpointVerifyDeps`.
- `packages/mcp-server/src/clickhouse-migrations.ts` depends on `packages/mcp-server/src/recall-telemetry.ts` and `packages/mcp-server/src/planes/clickhouse.ts`. `packages/mcp-server/src/cognition-runtime.ts` depends on injected `NexusPort` and helpers from calibration, consolidation, memory-class, plan-hint, and reinforcement modules named in its imports.

## Review notes

- Check changes to size, row, id, token, and record limits against every validation branch that returns `null`, returns a failure outcome, or throws `CapsuleError`.
- Check ordering assumptions: capsule records sorted by `id`, canary planes iterated in `PARITY_STORES` order, anchor batches reserved synchronously in `packages/mcp-server/src/chain-bridge.ts`, and health transitions flushed before slot emission in `pollSoon`.
- Check dedupe and idempotency inputs: capsule event builders, CDC `msgId` forwarding, chain bridge dedupe keys, `AnchorDispatcher` seen/in-flight maps, and `dedupingConsumer` eviction when size exceeds capacity.
- Check failure mapping: canary unavailable versus regression, checkpoint `unverified` versus `mismatch`, CDC publish throwing versus returning, and cognition methods swallowing errors into reports or empty results.
- Check credential and wire-format handling in `packages/mcp-server/src/chain-bridge-publisher.ts`, including `endpointFromUrl`, `infoEntitlesCredential`, header block construction, and buffer/framing limits.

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
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/client-registry.ts`
- `packages/mcp-server/src/cognition-runtime.ts`
- `packages/mcp-server/src/cognition-settings.ts`
