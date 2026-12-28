<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/50)","sourcesHash":"377bc6c645754ef1c5e146f35ff66efa021ece13e59134c7aada2071195c874b","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts","packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts"]} -->
# packages/mcp-server/src (5/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` implements recall-canary checks, capability routing, memory capsules, CDC relaying, chain-bridge publishing, checkpoint verification, ClickHouse migration validation, client-registry reading, and cognition settings/runtime.

## Interface

- `packages/mcp-server/src/canary-golden-set.ts` exports `GOLDEN_SET_MAX_BYTES`, `GOLDEN_SET_MAX_ROWS`, `GOLDEN_SET_MAX_IDS`, `GoldenSet`, `parseGoldenSet`, and `loadGoldenSet`.
- `packages/mcp-server/src/canary-golden.ts` exports `RECALL_ALERT_SUBJECT`, `CANARY_TOP_K`, `CanaryPlane`, `CanaryGoldenRow`, `CanaryPlanePort`, `CanaryAlertPort`, `CanaryPorts`, `PlaneAnswer`, `CanaryRegression`, `CanaryAlertOutcome`, `CanaryRunOutcome`, `parseCanaryGoldenFlag`, `compareCanary`, and `runCanary`; `runCanary` calls `compareCanary`, `parityByIntent`, and its internal plane sweep and alert helpers.
- `packages/mcp-server/src/canary-parity.ts` exports `IntentParity` and `parityByIntent`.
- `packages/mcp-server/src/capability-routing.ts` exports `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, and `claimVerdict`.
- `packages/mcp-server/src/capsule.ts` exports capsule constants, `CapsuleError`, record/manifest types, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `tombstoneCapsule`, payload parsers, and event builders `buildCapsuleExportEvent`, `capsuleExportEvent`, `buildCapsuleRedactEvent`, and `capsuleRedactEvent`.
- `packages/mcp-server/src/cdc-relay.ts` exports `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, and re-exports `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts` exports `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, and `publishJetStream`.
- `packages/mcp-server/src/chain-bridge.ts` exports subjects, timing constants, payload builders, `parseAnchorLine`, `SoonHealthTracker`, `journalScanSince`, `BridgeState`, `emptyBridgeState`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcher`, and `ChainBridgeCore`.
- `packages/mcp-server/src/chain-bridge-run.ts` exports nothing in the supplied code; it wires environment, state files, journal/RPC access, timers, and signals into `ChainBridgeCore` and `publishJetStream`.
- `packages/mcp-server/src/checkpoint-verify.ts` exports status/config/evidence types, `CheckpointVerifyError`, `verifyCheckpoint`, and `verifyEventAnchor`.
- `packages/mcp-server/src/clickhouse-migrations.ts` exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, and `migrationProblem`.
- `packages/mcp-server/src/client-registry.ts` exports `readClientSurfaces` and `registeredClients`.
- `packages/mcp-server/src/cognition-runtime.ts` exports `CognitionStats`, `CognitionDeps`, `CONSOLIDATION_WINDOW`, `CognitionRuntime`, and `anyCognition`; `packages/mcp-server/src/cognition-settings.ts` exports `CognitionSettings` and `loadCognitionSettings`.

## Contracts

- `parseGoldenSet` returns `null` for non-record input, empty/oversized row sets, invalid queries, unknown planes, empty expected maps, invalid id lists, invalid intent, or an anda expectation without a valid surface; `loadGoldenSet` also returns `null` for missing/non-file/oversized/unparseable files and catches read/parse errors.
- `compareCanary` skips unavailable planes, truncates answers to `k`, treats a missing query answer as empty, and emits missing ids in golden order; `runCanary` returns `skipped` when disabled, sweeps the three planes concurrently, and publishes an alert only when regressions exist.
- `parityByIntent` groups only intent-labelled rows, skips unavailable planes and planes with zero expected ids, and returns no feed for an intent with no scored stores.
- Capability parsing returns `{ ok: false, problem }` for invalid JSON, unknown surfaces, unknown fields, oversized/invalid capability lists, invalid limits, or invalid `requires`; `routeFor` separates eligible, partial, and undeclared surfaces, excluding undeclared guest surfaces from `undeclared`.
- Capsule validation throws `CapsuleError` with `rule` and `path` for shape, key, format, range, hash, order, count, digest, root, size, duplicate-id, and unknown-id failures; `importCapsule` converts `CapsuleError` to `{ ok: false, error }` and rethrows other errors. `tombstoneCapsule` preserves manifest `created_at`, `count`, and root fields via resealing and checks the root is unchanged.
- `topicForSubject` throws `CdcSubjectError` unless the subject has at least three dot-separated tokens starting with `fabric` and matching its token pattern; `redpandaPublisher` throws `CdcPublishError` when the plane result is not `ok`.
- `publishJetStream` returns `null` for wire-unsafe subject/dedupe input and for connect, handshake, broker-error, buffer-limit, timeout, or malformed-ack paths shown; `resolveEndpoint` caches only successful endpoint parses.
- `CheckpointVerify` code throws `CheckpointVerifyError` for invalid refs/config, missing events, non-checkpoint payloads in `verifyCheckpoint`, and ref mismatches; chain/hour read failures in `verifyAnchoredEvent` produce `unverified`, while hash/root/proof/memo/signer disagreements accumulate into `mismatch` only after the chain path reaches its checks.
- `migrationProblem` returns the first violated rule string or `null`, checking id order/format, non-empty up/down, single-statement table targets, expand-only additions, and inverse down statements.
- `readClientSurfaces` returns `null` for unreadable/invalid registries, non-string surface/state entries, or an empty filtered set; filtered states are exactly `not-installed` or prefixes of `dormant`.
- `CognitionRuntime.consolidationRound` returns `null` when off, returns an empty round for no recent entries or mismatched embeddings, skips writers without a space, catches round errors, and still increments counters; `reinforcementDue` returns `[]` when disabled, without classes, or on caught errors.

## Connections

- Canary files depend on `./anda/reliability.ts`, `./brief-recall-intent.ts`, `./canary-golden.ts`, `./docs-freshness.ts`, `./env-flag.ts`, and `./planes/nats.ts`.
- `packages/mcp-server/src/capsule.ts` depends on `@​substrate/ledger`, `./event.ts`, `./memory-record.ts`, `./memory-policy.ts`, and `./types.ts`.
- `packages/mcp-server/src/cdc-relay.ts` depends on `./fabric-outbox.ts` and `./planes/redpanda.ts`.
- Chain-bridge files depend on Node `net`, `tls`, `crypto`, `child_process`, `fs`, `path`, and `string_decoder`, plus `./chain-bridge.ts` and `./chain-bridge-publisher.ts`.
- `packages/mcp-server/src/checkpoint-verify.ts` depends on `@​substrate/ledger`, `./event.ts`, `./greptime.ts`, `./anchor-quorum.ts`, `./evm-anchor.ts`, `./redact.ts`, `./session-events.ts`, and `./types.ts`.
- `packages/mcp-server/src/clickhouse-migrations.ts` depends on `./recall-telemetry.ts` and `./planes/clickhouse.ts`; `packages/mcp-server/src/cognition-runtime.ts` depends on `./anda/port.ts`, `./confidence-calibration.ts`, `./cognition-settings.ts`, `./episode-consolidation.ts`, `./memory-class.ts`, `./plan-hint.ts`, `./reinforcement.ts`, and `./types.ts`.

## Review notes

- Check any change to limits, token/id patterns, plane names, or intent handling against both parsing and scoring paths, especially `parseGoldenSet`, `compareCanary`, and `scorePlane`.
- Check ordering assumptions in `compareCanary`, `AnchorDispatcher`, `ChainBridgeCore.scanJournal`, capsule record sorting, and `eventsAfterCursor`.
- Check error mapping at boundaries: `null` versus thrown `CapsuleError`/`CheckpointVerifyError`/`CdcPublishError`, `unavailable` versus regression, and `unverified` versus `mismatch`.
- Check dedupe, held-anchor, pending-health, and state-restore caps in `packages/mcp-server/src/chain-bridge.ts` together with the process wiring in `packages/mcp-server/src/chain-bridge-run.ts`.
- Check migration-rule changes against both up and down statements, including table-prefix, expand/contract, column, and index inverses.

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
