<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/48)","sourcesHash":"9f09710575e1c6b401b5c30f2942baa3cbe16ac9070a7eb4bebbdbc7d512f146","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts","packages/mcp-server/src/confidence-calibration.ts"]} -->
# packages/mcp-server/src (5/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This collection scores recall and capabilities, seals and verifies memory capsules and checkpoint anchors, relays committed changes and testnet chain events to streaming planes, validates ClickHouse migrations, and runs optional cognition and calibration tracking.

## Interface

- `packages/mcp-server/src/canary-parity.ts`: `parityByIntent(golden, answers, k)` returns `IntentParity[]`, grouping rows by `intent` and scoring each plane in `PARITY_STORES` via internal `scorePlane`.
- `packages/mcp-server/src/capability-routing.ts`: `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CapabilityProfile`, `CapabilitySettings`, `RankedSurface`, `Routing`, `ClaimVerdict`, and functions `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `routeFor`, `claimVerdict`.
- `packages/mcp-server/src/capsule.ts`: `CAPSULE_VERSION`, `CAPSULE_SCHEMA`, `MAX_CAPSULE_BYTES`, `MAX_CAPSULE_RECORDS`, `CapsuleError`, manifest/entry/payload types, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `tombstoneCapsule`, `parseCapsuleExportPayload`, `parseCapsuleRedactPayload`, `buildCapsuleExportEvent`, `capsuleExportEvent`, `buildCapsuleRedactEvent`, `capsuleRedactEvent`.
- `packages/mcp-server/src/cdc-relay.ts`: `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, and re-exported `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts`: `NatsEndpoint`, `PubAck`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `publishJetStream`; `packages/mcp-server/src/chain-bridge.ts`: subject/timing constants, payload builders, `parseAnchorLine`, `SoonHealthTracker`, `AnchorDispatcher`, `ChainBridgeCore`, `parseBridgeState`, `eventsAfterCursor`, `journalScanSince`; `packages/mcp-server/src/chain-bridge-run.ts` is executable wiring with no exported names shown, instantiating `ChainBridgeCore`.
- `packages/mcp-server/src/checkpoint-verify.ts`: `CHECKPOINT_VERIFY_STATUSES`, `CheckpointVerifyStatus`, `CheckpointVerifyError`, `verifyCheckpoint`, `verifyEventAnchor`; `packages/mcp-server/src/clickhouse-migrations.ts`: `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, `migrationProblem`; `packages/mcp-server/src/cognition-runtime.ts`: `CognitionRuntime`, `anyCognition`, `CONSOLIDATION_WINDOW`; `packages/mcp-server/src/cognition-settings.ts`: `CognitionSettings`, `loadCognitionSettings`; `packages/mcp-server/src/confidence-calibration.ts`: `CalibrationTracker`, `CalibrationReport`, `CALIBRATION_MIN_SAMPLES`, `armBelief`.

## Contracts

- `parityByIntent` skips rows with `intent === undefined`, omits planes where `scorePlane` returns `null`, and omits intents with no scored stores; `scorePlane` returns `null` when `answer.state !== "ok"` or total expected after deduplication is `0`, otherwise returns `hits/total` as `recallAtK`, counting a missing query in `missingQueries` and only inspecting `ids.slice(0, k)`.
- `parseCapabilityRegistry` and `requirementsOf` return `{ok:false, problem}` on invalid JSON, shape, token, or count limits (`CAPABILITY_MAX_PER_SURFACE=100`, `CAPABILITY_MAX_REQUIRES=20`) rather than throwing; `parseCapabilityMode` maps only `advisory`/`enforce` (trimmed, lower-cased) to those modes, otherwise `off`. `routeFor` puts profile-less non-guest surfaces in `undeclared`, fully matching surfaces in `eligible`, and sorts `partial` by missing count then surface name; `claimVerdict` approves empty requirements, otherwise requires no missing tokens.
- `exportCapsule` and `tombstoneCapsule` throw `CapsuleError` with `rule` and `path`; `importCapsule` returns `{ok:false, error}` for `CapsuleError` and rethrows other errors. Export rejects empty and oversized inputs, sorts parsed entries by `id`, and rejects duplicate ids; import checks byte/record limits, `records_sha256`, count, canonical lines, ascending ids, each record hash via `parseCapsuleRecord`, and `root_digest`.
- `topicForSubject` throws `CdcSubjectError` unless the subject is `fabric.<​table>.<​op>` with allowed token characters; `redpandaPublisher` throws `CdcPublishError` when the plane result is not `ok`. `dedupingConsumer` skips already-seen `dedupeKey` values, refreshes their position, and evicts the oldest entry above capacity (default `10000`, minimum `1`).
- `endpointFromUrl` returns `null` for non-`nats:`/`nats+tls:`/`tls:` protocols, missing hostname, or invalid port (default `4222`); `publishJetStream` returns `null` for wire-unsafe subject/dedupe key and on socket, timeout, broker-error, or malformed-ack paths. `ChainBridgeCore.pollSoon` and `scanJournal` guard concurrent runs with in-flight flags; `AnchorDispatcher` serializes publishes through one promise chain, defers follow events during `beginBatch`/`endBatch`, and holds later anchors behind a failed anchor up to `MAX_HELD_ANCHORS`.
- `verifyCheckpoint` and `verifyEventAnchor` throw `CheckpointVerifyError` for invalid ref/config, not-found, not-a-checkpoint, or ref-mismatch; other outcomes return one of `anchored`, `pending`, `unanchored`, `unverified`, `mismatch`. `migrationProblem` returns the first violation string or `null`. `CognitionRuntime.consolidationRound` and `reinforcementDue` catch errors and return partial/empty results; `CalibrationTracker.observe` ignores non-finite or out-of-`[0,1]` beliefs.

## Connections

- Internal: `canary-parity.ts` uses `PARITY_STORES` and types from `packages/mcp-server/src/anda/reliability.ts`; `capability-routing.ts` uses `SURFACES` and `isGuestSurface` from `packages/mcp-server/src/types.ts` and `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`; `cdc-relay.ts` wraps `Publish` from `packages/mcp-server/src/fabric-outbox.ts` and `RedpandaPlane` from `packages/mcp-server/src/planes/redpanda.ts`.
- `capsule.ts` uses `merkleRoot`, `bytesToHex`, `hexToBytes` from `@​substrate/ledger`, `canonicalJson` from `packages/mcp-server/src/event.ts`, and record/policy/type definitions from `packages/mcp-server/src/memory-record.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/types.ts`; it also uses `Bun.CryptoHasher` in `sha256Bytes`.
- `chain-bridge-run.ts` combines `chain-bridge.ts` and `chain-bridge-publisher.ts` with Node `child_process`, `fs`, `path`, and `string_decoder` for `journalctl`, RPC `fetch`, state persistence, and timers; the publisher itself uses Node `net`, `tls`, and `crypto`.
- `checkpoint-verify.ts` depends on `@​substrate/ledger` anchor/merkle helpers, `eventHash`, `INGEST_LAG_MS`/`AnchorRow`, quorum and EVM types, `redact`, and session-event parsing. `clickhouse-migrations.ts` uses DDL constants from `packages/mcp-server/src/recall-telemetry.ts` and `planes/clickhouse.ts`; `cognition-runtime.ts` delegates to consolidation, plan-hint, reinforcement, memory-class, and calibration modules via injected `CognitionDeps`.

## Review notes

- Check parity changes for deduplication of `expected[store]`, `k` slicing, missing-query counting, and exclusion of unavailable or zero-total planes; check capability changes for token validation, deduplication/sorting, guest-surface exclusion, and `undeclared` handling in `routeFor` versus `claimVerdict`.
- Check capsule changes for canonical-JSON byte construction, manifest fields preserved by `tombstoneCapsule`, strict key sets, field limits, timestamp/hash formats, and every `CapsuleError` path in export, import, and payload parsing.
- Check relay and bridge changes for subject-to-topic mapping, payload key precedence in `keyForPayload`, dedupe-key construction, `AnchorDispatcher` ordering/blocking/held-cap handling, persisted-state sanitization in `parseBridgeState`, and health-transition ordering in `pollSoon` and `flushHealth`.
- Check publisher changes for endpoint parsing (IPv6 brackets, userinfo forms), cached-endpoint behaviour in `resolveEndpoint`, `infoEntitlesCredential` gating before `CONNECT`, HPUB framing, buffer limit (`1024*1024`), and timeout handling; check runner changes for absolute `CHAIN_BRIDGE_STATE_PATH` enforcement, journal-follow line cap, and shutdown/timer wiring.
- Check verification changes for the stored-hash precheck, hour closure and anchor-lag branches, leaf/proof/root/count comparisons, chain-genesis and signer-window checks, and the distinction between thrown caller errors and returned `unverified`/`mismatch` statuses; check migration changes for id ordering, statement targeting, expand-only-adds, and up/down inversion; check cognition changes for mode gating, window limit (`CONSOLIDATION_WINDOW=60`), scheduled-reinforcement bookkeeping, and calibration verdict thresholds.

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
- `packages/mcp-server/src/cognition-runtime.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/confidence-calibration.ts`
