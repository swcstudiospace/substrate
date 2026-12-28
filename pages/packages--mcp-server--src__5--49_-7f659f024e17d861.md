<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/49)","sourcesHash":"4b8483ded643f8fa1d24872c3e1ee09196a4873c9a7773d5c0a28dcc28378e6c","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts","packages/mcp-server/src/confidence-calibration.ts"]} -->
# packages/mcp-server/src (5/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements canary recall scoring, capability routing, memory capsules, CDC and chain-bridge publishing, checkpoint verification, ClickHouse migration checks, client lookup, and in-process cognition and calibration tracking.

Interface

- `packages/mcp-server/src/canary-parity.ts` exports `IntentParity` and `parityByIntent(golden, answers, k)`; no call site is shown in the supplied source.
- `packages/mcp-server/src/capability-routing.ts` exports `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, and `claimVerdict`; no call site is shown.
- `packages/mcp-server/src/capsule.ts` exports capsule constants, `CapsuleError`, `CapsuleEntry`, `CapsuleManifest`, `CapsuleOutput`, `ImportedCapsule`, `ImportResult`, `ExportOptions`, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `tombstoneCapsule`, and the `memory.capsule.*` payload parsers and event builders; internal calls chain `exportCapsule`/`tombstoneCapsule` through `parseCapsuleRecord`, `seal`, and `readCapsule`.
- `packages/mcp-server/src/cdc-relay.ts` exports `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, and re-exports `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts` exports `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, and `publishJetStream`; `packages/mcp-server/src/chain-bridge-run.ts` is the shown caller of `resolveEndpoint` and `publishJetStream`.
- `packages/mcp-server/src/chain-bridge.ts` exports subject and timing constants, payload builders, `parseAnchorLine`, `SoonHealthTracker`, `journalScanSince`, `BridgeState`, `emptyBridgeState`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcher`, and `ChainBridgeCore`; `packages/mcp-server/src/chain-bridge-run.ts` constructs `ChainBridgeCore` and drives `scanJournal`, `pollSoon`, `emitAnchor`, and `skipFailedAnchor`.
- `packages/mcp-server/src/checkpoint-verify.ts` exports `CHECKPOINT_VERIFY_STATUSES`, `DEFAULT_ANCHOR_LAG_MS`, `DEFAULT_MAX_LEAVES`, `CheckpointVerifyError`, dependency and result types, `verifyCheckpoint`, and `verifyEventAnchor`; no call site is shown.
- `packages/mcp-server/src/clickhouse-migrations.ts` exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, and `migrationProblem`.
- `packages/mcp-server/src/client-registry.ts` exports `readClientSurfaces` and `registeredClients`, the latter caching the former.
- `packages/mcp-server/src/cognition-settings.ts` exports `CognitionSettings` and `loadCognitionSettings`; `packages/mcp-server/src/cognition-runtime.ts` exports `CognitionStats`, `CognitionDeps`, `CONSOLIDATION_WINDOW`, `CognitionRuntime`, and `anyCognition`, and internally calls `planHintFor`, `runConsolidation`, and `dueReinforcements`.
- `packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES`, `CalibrationTracker`, and `armBelief`; `CognitionRuntime.observeVerdict` and `stats` call the tracker.

Contracts

- `parityByIntent` skips rows without `intent`, groups in first-seen order, omits planes whose answer is not `ok` or whose expected set is empty, deduplicates expected ids, counts `missingQueries` when no result matches `row.query`, and computes `recallAtK` as hits over total expected after `slice(0, k)`.
- `parseCapabilityRegistry` and `requirementsOf` return `{ok:false, problem}` on the first invalid key, token, type, or size limit; `parseCapabilityMode` maps only `advisory`/`enforce` (trimmed, lowercased) to those modes and everything else to `off`. `routeFor` excludes undeclared guest surfaces, sorts `partial` by missing count then name, and `claimVerdict` passes empty requirements or a profile holding all requirements.
- `exportCapsule` throws `CapsuleError` for empty, oversized, duplicate-id, malformed, or hash-mismatched input and sorts by `id`; `importCapsule` returns `{ok:false, error}` for `CapsuleError` and rethrows other errors. `readCapsule` enforces byte and record limits, canonical JSON lines, strict ascending ids, `records_sha256`, count, per-record content hash via `parseCapsuleRecord`, and Merkle root. `tombstoneCapsule` throws on unknown ids or empty `ids`, preserves `created_at`, `count`, and root, and lists only newly tombstoned ids.
- `topicForSubject` throws `CdcSubjectError` unless the subject has at least three dot-separated tokens starting with `fabric`; `redpandaPublisher` throws `CdcPublishError` when the plane result is not `ok`. `dedupingConsumer` skips already-seen `dedupeKey` values, refreshes their position, and evicts oldest beyond capacity (minimum 1).
- `endpointFromUrl` returns `null` for non-`nats:`/`nats+tls:`/`tls:` URLs, bad ports, or missing host; `resolveEndpoint` caches only a successful parse and tries `CHAIN_BRIDGE_NATS_URL` then `SUBSTRATE_NATS_URL`. `publishJetStream` resolves `null` for wire-unsafe subject/dedupe key, timeout, socket error, `-ERR`, oversized buffer, malformed framing, ack error, or a PUBACK lacking string `stream` and numeric `seq`, and it requires `infoEntitlesCredential` before writing CONNECT credentials on a plaintext endpoint.
- `SoonHealthTracker` emits one `down` per episode, `up` only under its failure/stall recovery rules, ignores slot advances greater than `MAX_SLOT_ADVANCE` and regressions. `parseBridgeState` returns `emptyBridgeState` on unparseable input and drops invalid signatures, non-wire-safe dedupe keys, and out-of-range counts/slots/timestamps, capping held anchors at 256. `AnchorDispatcher` serializes publishes on one promise chain, defers emits during `beginBatch`, holds later anchors behind a failed anchor up to `MAX_HELD_ANCHORS`, and `skipFailed` clears that block without publishing it. `ChainBridgeCore.pollSoon` and `scanJournal` are single-flight via `pollInFlight`/`scanInFlight`.
- `verifyCheckpoint` and `verifyEventAnchor` throw `CheckpointVerifyError` for invalid ref/config, not-found, ref mismatch, and (for checkpoints) non-checkpoint payloads; other outcomes return one of `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch`. Dependency read failures and unreachable chain reads produce `unverified`; `mismatch` requires the stored-hash, leaf, root, memo, proof, signer, or transaction checks to disagree after the relevant read succeeds.
- `migrationProblem` returns the first violation string or `null`, requiring ascending `NNNN-name` ids, non-empty up/down, single statements naming a `${CLICKHOUSE_TABLE_PREFIX}` table without `;`, expand statements that only add, and down statements that undo up at table/column/index level.
- `readClientSurfaces` returns `null` on read/parse/shape errors, any non-string `surface`/`state`, or an empty kept set, and excludes `not-installed` and `dormant*` states.
- `CalibrationTracker.observe` ignores non-finite or out-of-[0,1] belief; `report` returns `unknown` below 30 samples. `CognitionRuntime.consolidationRound` returns `null` when off and an all-zero round on empty/embed-mismatch input, catching errors; `reinforcementDue` returns `[]` when off, on null/empty classes, or on error; `hintFor` returns `null` when off.

Connections

- `packages/mcp-server/src/canary-parity.ts` depends on types and `PARITY_STORES` from `packages/mcp-server/src/anda/reliability.ts`, `RecallIntent`, and canary golden types.
- `packages/mcp-server/src/capability-routing.ts` depends on `ParseOutcome`, `SURFACES`, `Surface`, and `isGuestSurface`.
- `packages/mcp-server/src/capsule.ts` depends on `@​substrate/ledger` hashing/Merkle helpers, `canonicalJson`, memory-record hash matching, `isMemoryKind`, and core actor/trust/event types.
- `packages/mcp-server/src/cdc-relay.ts` depends on the outbox `Publish` type and Redpanda plane types.
- The chain-bridge files depend on Node `net`/`tls`/`crypto`, child-process `journalctl`, filesystem state persistence, and injected publish/fetch functions.
- `packages/mcp-server/src/checkpoint-verify.ts` depends on `@​substrate/ledger` hour/Merkle/signer helpers, `eventHash`, Greptime anchor rows and ingest lag, session-event parsing, and `redact`.
- `packages/mcp-server/src/clickhouse-migrations.ts` depends on recall telemetry DDL and the ClickHouse table prefix; `packages/mcp-server/src/cognition-runtime.ts` and `packages/mcp-server/src/cognition-settings.ts` depend on Nexus port, consolidation, plan-hint, reinforcement, memory-class, calibration, env-flag, and plane-mode modules.

Review notes

- Check parity grouping, plane omission, deduplication, and `k` slicing against rows with repeated expected ids and missing query results.
- Check capability token validation, surface/guest handling, and `enforce`-relevant `claimVerdict` paths for undeclared and `null` surfaces.
- Check capsule canonicalization, sort/duplicate handling, hash/root recomputation, tombstone idempotence, and payload strictness after any field or limit change.
- Check CDC subject parsing, entity-key field precedence, publish-failure propagation, and dedupe eviction order.
- Check chain-bridge state restore bounds, cursor fallback, held/failed anchor ordering, health dedupe-key uniqueness, publisher credential gating, and wire-safety rejection.
- Check checkpoint status precedence so read failures stay `unverified` and do not become `mismatch`.
- Check migration inverse checks, cognition fail-open catches, and calibration sample thresholds.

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
- `packages/mcp-server/src/confidence-calibration.ts`
