<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/49)","sourcesHash":"9eb1574f465a79ed07d83534edef78c689988f2ecb3e37a0321f867a7fc6620c","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts","packages/mcp-server/src/confidence-calibration.ts"]} -->
# packages/mcp-server/src (5/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` contains helpers and runtimes for recall parity, capability routing, memory capsules, CDC and chain bridging, checkpoint verification, ClickHouse migrations, client registration, and cognition features.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/canary-parity.ts`: `IntentParity`, `parityByIntent`.
- `packages/mcp-server/src/capability-routing.ts`: `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, `claimVerdict`.
- `packages/mcp-server/src/capsule.ts`: `CAPSULE_VERSION`, `CAPSULE_SCHEMA`, `MAX_CAPSULE_BYTES`, `MAX_CAPSULE_RECORDS`, `CAPSULE_EXPORT_ACTION`, `CAPSULE_REDACT_ACTION`, `CapsuleRule`, `CapsuleError`, `CapsuleEntry`, `CapsuleManifest`, `CapsuleOutput`, `ImportedCapsule`, `ImportResult`, `ExportOptions`, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `RedactedCapsule`, `tombstoneCapsule`, `CapsuleExportPayload`, `CapsuleRedactPayload`, `CapsuleEventPayload`, `CapsuleEventDraft`, `parseCapsuleExportPayload`, `parseCapsuleRedactPayload`, `buildCapsuleExportEvent`, `capsuleExportEvent`, `buildCapsuleRedactEvent`, `capsuleRedactEvent`.
- `packages/mcp-server/src/cdc-relay.ts`: `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts`: `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, `publishJetStream`.
- `packages/mcp-server/src/chain-bridge-run.ts`: no exports shown; it wires timers, journal following, RPC polling and shutdown around imports from the two chain-bridge files below.
- `packages/mcp-server/src/chain-bridge.ts`: subject and timing constants, `MAX_PENDING_HEALTH`, `MAX_HELD_ANCHORS`, `MAX_SLOT_ADVANCE`, `AnchorEvent`, `parseAnchorLine`, `soonSlotDedupeKey`, `anchorDedupeKey`, `isoZ`, payload builders, `shouldEmitSlot`, health and state types, `emptySoonHealthSnapshot`, `SoonHealthTracker`, `journalScanSince`, `BridgeState`, `emptyBridgeState`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcherDeps`, `AnchorDispatcher`, `ChainBridgeCoreDeps`, `ChainBridgeCore`. Within the given sources, `packages/mcp-server/src/chain-bridge-run.ts` calls `ChainBridgeCore`, `parseAnchorLine`, `journalScanSince`, `parseBridgeState`, `publishJetStream` and `resolveEndpoint`.
- `packages/mcp-server/src/checkpoint-verify.ts`: `CHECKPOINT_VERIFY_STATUSES`, `CheckpointVerifyStatus`, `DEFAULT_ANCHOR_LAG_MS`, `DEFAULT_MAX_LEAVES`, `CheckpointVerifyErrorCode`, `CheckpointVerifyError`, record/read/config/deps/evidence/result types, `verifyCheckpoint`, `verifyEventAnchor`.
- `packages/mcp-server/src/clickhouse-migrations.ts`: `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, `migrationProblem`.
- `packages/mcp-server/src/client-registry.ts`: `readClientSurfaces`, `registeredClients`.
- `packages/mcp-server/src/cognition-runtime.ts`: `CognitionStats`, `CognitionDeps`, `CONSOLIDATION_WINDOW`, `CognitionRuntime`, `anyCognition`; its methods call `planHintFor`, `runConsolidation` and `dueReinforcements` from imported modules.
- `packages/mcp-server/src/cognition-settings.ts`: `CognitionSettings`, `loadCognitionSettings`.
- `packages/mcp-server/src/confidence-calibration.ts`: `CalibrationReport`, `CALIBRATION_MIN_SAMPLES`, `CalibrationTracker`, `armBelief`.

## Contracts (invariants and failure behaviour the code enforces)

- `parityByIntent` skips rows with `intent === undefined`, groups in first-seen order, calls `scorePlane` per `PARITY_STORES` entry, drops `null` scores and intents with no scores, deduplicates expected ids, slices result ids to `k`, counts rows whose query is absent as `missingQueries`, and returns `null` from `scorePlane` when `answer.state !== "ok"` or total expected is zero.
- `parseCapabilityMode` returns `off` unless the trimmed lower-case value is exactly `advisory` or `enforce`. `parseCapabilityRegistry` returns a `ParseOutcome` failure for invalid JSON, non-object top level, unknown surfaces, non-object profiles, keys other than `capabilities`/`limits`, invalid or over-limit capability arrays, and non-number/string limit values; it deduplicates and sorts capabilities. `requirementsOf` fails for non-arrays, more than `CAPABILITY_MAX_REQUIRES`, or tokens failing `TOKEN`; it deduplicates and sorts. `routeFor` puts declared surfaces with no missing tokens in `eligible`, other declared surfaces in `partial` sorted by missing count then name, and undeclared non-guest surfaces in `undeclared`. `claimVerdict` passes empty requirements, otherwise requires a declared profile containing every token.
- `packages/mcp-server/src/capsule.ts` validates plain objects, exact key sets, string lengths, patterns, integer ranges, ISO timestamps, enums and content hashes via `CapsuleError` with `rule` and `path`. `exportCapsule` rejects empty or over-limit record sets, duplicate ids after sorting by `id`, and outputs whose bytes exceed `MAX_CAPSULE_BYTES`. `readCapsule` checks byte type, emptiness, size, manifest canonical form, `records_sha256`, trailing newline, count, per-line canonical form, strictly ascending ids, record hash checks via `parseCapsuleRecord`, and Merkle root equality. `importCapsule` converts `CapsuleError` to `{ ok: false, error }` and rethrows other errors. `tombstoneCapsule` validates reason and ids, rejects unknown ids, recomputes sealing via `seal`, and throws `root_mismatch` if the root changes.
- `topicForSubject` throws `CdcSubjectError` unless the subject splits into at least three tokens, starts with `fabric`, and every token matches its pattern. `redpandaPublisher` throws `CdcPublishError` when `plane.publish` returns non-`ok`. `dedupingConsumer` stores dedupe keys in a `Set`, refreshes existing keys, skips the handler for duplicates, and evicts the oldest entry above capacity (default `10_000`, minimum `1`).
- `endpointFromUrl` returns `null` for unparsable URLs, non-`nats:`/`nats+tls:`/`tls:` protocols, invalid ports and empty hostnames; default port is `4222`. `resolveEndpoint` tries `CHAIN_BRIDGE_NATS_URL` then `SUBSTRATE_NATS_URL`, caches only a successful parse, and returns `null` if neither parses. `publishJetStream` returns `Promise.resolve(null)` for wire-unsafe subject or dedupe key, and resolves `null` on the handled socket, timeout, broker-error and bad-ack paths in the shown code.
- `parseAnchorLine` accepts only the shown anchored-line regex and returns `null` otherwise. `SoonHealthTracker.observeSlot` ignores advances greater than `MAX_SLOT_ADVANCE` and regressions for tracker movement, and emits at most one transition per episode branch in the shown logic. `parseBridgeState` returns `emptyBridgeState()` for unparsable or non-object input and sanitises counts, slots, timestamps, signatures, wire-safe dedupe keys, pending health (capped in `ChainBridgeCore.emitHealth` at `MAX_PENDING_HEALTH`) and held anchors (capped at `MAX_HELD_ANCHORS` in restore and dispatcher paths). `AnchorDispatcher` serialises publishes through one promise chain, defers emits during batches, holds non-failed anchors behind a failed anchor, and persists state through injected `saveState`.
- `verifyCheckpoint` and `verifyEventAnchor` throw `CheckpointVerifyError` for invalid refs/config, missing events, non-checkpoint payloads in `verifyCheckpoint`, and reader ref mismatches. In `verifyAnchoredEvent`, stored-hash format or recomputed-hash disagreement returns `mismatch`; missing ingest hour returns `unanchored`; unclosed hour returns `pending`; thrown dependency reads for anchors, leaves, genesis or transaction produce `unverified` in the branches shown; ledger/chain disagreements accumulated in `findings` return `mismatch`; unresolved signer-window notes return `unverified`; otherwise the shown path returns `anchored`.
- `migrationProblem` returns a string for the first violated rule it reaches and `null` otherwise: id format/ascending order, non-empty `up`/`down`, single statements targeting the ClickHouse prefix without `;`, expand statements restricted by its regex checks, created/dropped table and column/index inverse checks, and a contract restriction on dropping tables created earlier.
- `readClientSurfaces` returns `null` on read/parse failure, malformed registry shape, malformed entries, or an empty filtered set; otherwise it returns sorted unique surfaces excluding states `not-installed` and prefixed `dormant`. `registeredClients` caches the first result per process.
- `CognitionRuntime.consolidationRound` returns `null` when mode is `off`, returns a zero report for empty input or embed-length mismatch, catches errors around the shown round body, and still increments round counters and aggregates the partial round. `reinforcementDue` returns `[]` when disabled, when kind classes are `null`/empty, or on caught errors. `CalibrationTracker.observe` ignores non-finite or out-of-`[0,1]` beliefs; `report` sorts by source and assigns verdicts using `CALIBRATION_MIN_SAMPLES`, `0.15` and `0.25` thresholds.

## Connections (what it depends on)

- `packages/mcp-server/src/canary-parity.ts` imports types and `PARITY_STORES` from `packages/mcp-server/src/anda/reliability.ts`, `RecallIntent` from `packages/mcp-server/src/brief-recall-intent.ts`, and canary types from `packages/mcp-server/src/canary-golden.ts`.
- `packages/mcp-server/src/capability-routing.ts` imports `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts` and surface helpers/types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/capsule.ts` imports `bytesToHex`, `hexToBytes`, `merkleRoot` from `@​substrate/ledger`, `canonicalJson` from `packages/mcp-server/src/event.ts`, record types and `matchEntryHash` from `packages/mcp-server/src/memory-record.ts`, `isMemoryKind` from `packages/mcp-server/src/memory-policy.ts`, and actor/trust/event types from `packages/mcp-server/src/types.ts`; it also uses `Bun.CryptoHasher` in `sha256Bytes`.
- `packages/mcp-server/src/cdc-relay.ts` imports `Publish` from `packages/mcp-server/src/fabric-outbox.ts` and Redpanda types from `packages/mcp-server/src/planes/redpanda.ts`.
- `packages/mcp-server/src/chain-bridge-publisher.ts` imports `randomUUID` from `node:crypto`, `connect` from `node:net`, and TLS `connect` from `node:tls`.
- `packages/mcp-server/src/chain-bridge-run.ts` imports Node child-process, filesystem, string-decoder and path modules, plus `packages/mcp-server/src/chain-bridge.ts` and `packages/mcp-server/src/chain-bridge-publisher.ts`.
- `packages/mcp-server/src/checkpoint-verify.ts` imports ledger functions/types from `@​substrate/ledger`, `eventHash` from `packages/mcp-server/src/event.ts`, Greptime/anchor/EVM/redact/session-event helpers, and `SubstrateEvent` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/clickhouse-migrations.ts` imports recall DDL/table from `packages/mcp-server/src/recall-telemetry.ts` and `CLICKHOUSE_TABLE_PREFIX` from `packages/mcp-server/src/planes/clickhouse.ts`.
- `packages/mcp-server/src/client-registry.ts` imports `readFileSync` from `node:fs` and resolves `infra/identity/clients.json` relative to the module.
- `packages/mcp-server/src/cognition-runtime.ts` imports the Nexus port type, calibration, settings, consolidation, memory-class, plan-hint, reinforcement modules and `MemoryEntry`; `packages/mcp-server/src/cognition-settings.ts` imports plane-mode parsing from `packages/mcp-server/src/planes/plane-kit.ts`.

## Review notes (what to check when it changes)

- Check any change to grouping, deduplication, slicing or missing-query counting in `packages/mcp-server/src/canary-parity.ts` against intents with zero expected ids and planes whose `state` is not `ok`.
- Check capability changes for the exact mode strings, registry key rejection, token validation, sorting/deduplication, guest handling in `routeFor`, and the `surface === null` path in `claimVerdict`.
- Check capsule changes for canonical JSON usage, key-set strictness, hash/root recomputation, id ordering, byte/count limits, and the distinction between thrown `CapsuleError`s and `importCapsule`'s `{ ok: false }` result.
- Check CDC and publisher changes for thrown versus `null` failure signals: `redpandaPublisher` throws on non-`ok`, while `publishJetStream` resolves `null` on its handled failure paths.
- Check chain-bridge changes for dedupe-key construction, batch reservation in `AnchorDispatcher`, failed-anchor blocking and held-queue caps, state sanitisation bounds, health-transition persistence, and the credential gate in `infoEntitlesCredential`.
- Check checkpoint changes for the five returned statuses, which errors throw `CheckpointVerifyError`, which dependency failures map to `unverified`, and which disagreements accumulate into `mismatch`.
- Check migration changes by running the rules in `migrationProblem` mentally against both `up` and `down`: statement target, expand/contract phase, and column/index/table inverses.
- Check client-registry and cognition changes for `null` versus empty results, per-process caching, disabled-mode returns, swallowed-error boundaries, counter increments, and calibration threshold/sample-count behaviour.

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
