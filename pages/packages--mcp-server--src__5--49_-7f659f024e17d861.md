<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/49)","sourcesHash":"93873bdc37029337bc4c1663213c6006d63ec5a6fd80d2d2d0896d9b9cc9dc22","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts","packages/mcp-server/src/confidence-calibration.ts"]} -->
# packages/mcp-server/src (5/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This chunk of `packages/mcp-server/src` contains scoring, routing, capsule, relay, chain-bridge, verification, migration, registry, and cognition logic.

## Interface

- `packages/mcp-server/src/canary-parity.ts`: `IntentParity`, `parityByIntent(golden, answers, k)`. No caller is shown in this chunk.
- `packages/mcp-server/src/capability-routing.ts`: `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, `claimVerdict`. No caller is shown.
- `packages/mcp-server/src/capsule.ts`: `CAPSULE_VERSION`, `CAPSULE_SCHEMA`, `MAX_CAPSULE_BYTES`, `MAX_CAPSULE_RECORDS`, `CAPSULE_EXPORT_ACTION`, `CAPSULE_REDACT_ACTION`, `CapsuleRule`, `CapsuleError`, `CapsuleEntry`, `CapsuleManifest`, `CapsuleOutput`, `ImportedCapsule`, `ImportResult`, `ExportOptions`, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `RedactedCapsule`, `tombstoneCapsule`, `CapsuleExportPayload`, `CapsuleRedactPayload`, `CapsuleEventPayload`, `CapsuleEventDraft`, `parseCapsuleExportPayload`, `parseCapsuleRedactPayload`, `buildCapsuleExportEvent`, `capsuleExportEvent`, `buildCapsuleRedactEvent`, `capsuleRedactEvent`. No external caller is shown.
- `packages/mcp-server/src/cdc-relay.ts`: `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, re-exported `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts`: `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, `publishJetStream`. Called by `packages/mcp-server/src/chain-bridge-run.ts`.
- `packages/mcp-server/src/chain-bridge.ts`: subject and timing constants, `AnchorEvent`, `parseAnchorLine`, dedupe-key and payload builders, `shouldEmitSlot`, health types, `SoonHealthTracker`, `journalScanSince`, `BridgeState`, `emptyBridgeState`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcher`, `ChainBridgeCore`. Called by `packages/mcp-server/src/chain-bridge-run.ts`.
- `packages/mcp-server/src/chain-bridge-run.ts`: executable entry point with no exported names; it wires state, RPC, journal, timers, publisher, and `ChainBridgeCore`.
- `packages/mcp-server/src/checkpoint-verify.ts`: `CHECKPOINT_VERIFY_STATUSES`, `CheckpointVerifyStatus`, `DEFAULT_ANCHOR_LAG_MS`, `DEFAULT_MAX_LEAVES`, `CheckpointVerifyError`, record/read/config/deps/evidence/result types, `verifyCheckpoint`, `verifyEventAnchor`. No caller is shown.
- `packages/mcp-server/src/clickhouse-migrations.ts`: `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, `migrationProblem`.
- `packages/mcp-server/src/client-registry.ts`: `readClientSurfaces(path)`, `registeredClients()`.
- `packages/mcp-server/src/cognition-runtime.ts`: `CognitionStats`, `CognitionDeps`, `CONSOLIDATION_WINDOW`, `CognitionRuntime` with `noteClass`, `hintFor`, `observeVerdict`, `consolidationRound`, `reinforcementDue`, `stats`, plus `anyCognition`.
- `packages/mcp-server/src/cognition-settings.ts`: `CognitionSettings`, `loadCognitionSettings(env)`.
- `packages/mcp-server/src/confidence-calibration.ts`: `CalibrationReport`, `CALIBRATION_MIN_SAMPLES`, `CalibrationTracker`, `armBelief`.

## Contracts

`parityByIntent` groups by defined `intent` in first-seen map order, drops planes whose `answer.state !== "ok"` or whose deduplicated expected total is zero, slices result ids to `k`, counts missing query results in `missingQueries`, and emits no intent with zero stores.

`parseCapabilityRegistry` and `requirementsOf` return `{ok:false, problem}` on the first validation failure shown; successful capabilities and requirements are deduplicated and sorted. `routeFor` puts undeclared non-guest surfaces in `undeclared`, fully matching declared surfaces in `eligible`, and sorts `partial` by missing count then surface name. `claimVerdict` allows empty requirements for any surface.

`exportCapsule` throws `CapsuleError` for empty, oversized, duplicate-id, malformed, or content-hash-mismatched records; it sorts entries by `id`. `importCapsule` returns `{ok:false, error}` for `CapsuleError` and rethrows other errors. `readCapsule` checks byte/record limits, UTF-8, manifest canonical form, `records_sha256`, line count, per-line canonical form, strict ascending ids, content hashes, and Merkle root. `tombstoneCapsule` throws for unknown ids or empty `ids`, keeps manifest `created_at`, `count`, and root fields via resealing, and throws if the root changes.

`topicForSubject` throws `CdcSubjectError` unless the subject has at least three valid dot-separated tokens starting with `fabric`. `redpandaPublisher` throws `CdcPublishError` when `plane.publish` returns non-`ok`. `dedupingConsumer` skips already-seen `dedupeKey` values and evicts oldest entries above capacity.

`publishJetStream` returns `null` for wire-unsafe subject/dedupe key, socket errors, timeouts, oversized buffer, broker errors, malformed acks, and unentitled plaintext credentials; it resolves a `PubAck` only when the ack has string `stream` and numeric `seq`.

`SoonHealthTracker` emits one `down` per episode and `up` only under its failure/stall recovery conditions; advances are ignored when regressed or more than `MAX_SLOT_ADVANCE` ahead. `parseBridgeState` returns `emptyBridgeState()` on JSON/shape failure and filters persisted signatures, health entries, held anchors, slots, and timestamps through its validators and caps. `AnchorDispatcher` serializes publishes through one promise chain, defers during batches, holds later anchors behind the first failed anchor up to `MAX_HELD_ANCHORS`, and persists failed/held/cursor state through `saveState`.

`verifyCheckpoint` throws `CheckpointVerifyError` for invalid ref/config, not-found, not-a-checkpoint, and ref-mismatch. Other outcomes are one of `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch`; dependency read failures in `verifyAnchoredEvent` produce `unverified` in the paths shown.

`migrationProblem` returns the first problem string or `null`; it requires ascending `NNNN-` ids, non-empty `up`/`down`, single statements targeting the configured prefix without `;`, expand-only additions, and matching up/down inverses for tables, columns, and indexes.

`readClientSurfaces` returns sorted unique surfaces excluding `not-installed` and `dormant*`, and returns `null` on read/parse/shape failure or when no surface remains. `registeredClients` caches the first result per process.

`CognitionRuntime.consolidationRound` and `reinforcementDue` catch errors and return the accumulated round or `[]`; `hintFor` returns `null` when `settings.planHint` is false. `CalibrationTracker.observe` ignores non-finite or out-of-`[0,1]` beliefs; `report` sorts by source and uses sample count plus Brier thresholds for its verdict.

## Connections

`packages/mcp-server/src/canary-parity.ts` imports types and `PARITY_STORES` from `packages/mcp-server/src/anda/reliability.ts`, `RecallIntent` from `packages/mcp-server/src/brief-recall-intent.ts`, and canary types from `packages/mcp-server/src/canary-golden.ts`.

`packages/mcp-server/src/capability-routing.ts` imports `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts` and surface helpers/types from `packages/mcp-server/src/types.ts`.

`packages/mcp-server/src/capsule.ts` imports ledger hashing helpers from `@​substrate/ledger`, `canonicalJson` from `packages/mcp-server/src/event.ts`, record helpers/types from `packages/mcp-server/src/memory-record.ts`, `isMemoryKind` from `packages/mcp-server/src/memory-policy.ts`, and actor/trust/event types from `packages/mcp-server/src/types.ts`. It uses `Bun.CryptoHasher` in `sha256Bytes`.

`packages/mcp-server/src/cdc-relay.ts` imports `Publish` from `packages/mcp-server/src/fabric-outbox.ts` and Redpanda types from `packages/mcp-server/src/planes/redpanda.ts`.

`packages/mcp-server/src/chain-bridge-publisher.ts` uses `node:crypto`, `node:net`, and `node:tls`. `packages/mcp-server/src/chain-bridge-run.ts` uses Node child-process, filesystem, string-decoder, and path APIs, plus `packages/mcp-server/src/chain-bridge.ts` and `packages/mcp-server/src/chain-bridge-publisher.ts`.

`packages/mcp-server/src/checkpoint-verify.ts` imports ledger anchor/Merkle helpers from `@​substrate/ledger`, `eventHash` from `packages/mcp-server/src/event.ts`, ingest/anchor types from `packages/mcp-server/src/greptime.ts`, and types/helpers from `packages/mcp-server/src/anchor-quorum.ts`, `packages/mcp-server/src/evm-anchor.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/session-events.ts`, and `packages/mcp-server/src/types.ts`.

`packages/mcp-server/src/clickhouse-migrations.ts` imports recall DDL/table from `packages/mcp-server/src/recall-telemetry.ts` and the table prefix from `packages/mcp-server/src/planes/clickhouse.ts`. `packages/mcp-server/src/client-registry.ts` uses `node:fs` and a repo-relative `infra/identity/clients.json` URL.

`packages/mcp-server/src/cognition-runtime.ts` imports `NexusPort`, calibration, settings, consolidation, memory-class, plan-hint, reinforcement, and memory-entry types from sibling modules. `packages/mcp-server/src/cognition-settings.ts` imports `packages/mcp-server/src/env-flag.ts` and plane-mode parsing from `packages/mcp-server/src/planes/plane-kit.ts`.

## Review notes

Check parity changes against empty expected sets, duplicate expected ids, duplicate query entries, `k` truncation, first-seen intent order, and planes missing from `answers`. Check capability changes for fail-fast registry errors, deduplication/sorting, guest-surface exclusion in `routeFor`, and empty-requirement claims.

Check capsule changes for canonical-byte stability, strict key sets, id ordering, tombstone/root preservation, size/count limits, and the distinction between returned `ImportResult` errors and thrown `CapsuleError`s. Check CDC and publisher changes for subject token validation, entity-key fallback order, thrown publish failures, dedupe LRU eviction, wire-safety rejection, credential gating, and ack parsing.

Check chain-bridge changes for batch deferral order, failed-anchor blocking and held-queue caps, state restore filtering, health-episode transitions, pending-health identity removal, and slot-emission gating. Check checkpoint changes for the throw-versus-status boundary, hour closure/lag handling, leaf-limit behavior, memo/root/count comparisons, signer-window checks, and redacted reason truncation.

Check migration changes for statement-target parsing, expand restrictions, contract inverse completeness, and created-table tracking across migrations. Check registry, cognition, and calibration changes for `null` versus empty results, per-process caching, fail-open catches, cooldown scheduling state, and invalid-belief filtering.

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
