<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/49)","sourcesHash":"377bc6c645754ef1c5e146f35ff66efa021ece13e59134c7aada2071195c874b","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts","packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/client-registry.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts"]} -->
# packages/mcp-server/src (5/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides recall-canary checks, capability routing, memory-capsule handling, CDC and chain-bridge publishing, checkpoint verification, and cognition runtime/settings helpers.

## Interface

- `packages/mcp-server/src/canary-golden-set.ts` exports `GOLDEN_SET_MAX_BYTES`, `GOLDEN_SET_MAX_ROWS`, `GOLDEN_SET_MAX_IDS`, `GoldenSet`, `parseGoldenSet`, and `loadGoldenSet`. No caller is shown in the given sources.
- `packages/mcp-server/src/canary-golden.ts` exports `RECALL_ALERT_SUBJECT`, `CANARY_TOP_K`, `CanaryPlane`, `CanaryGoldenRow`, `CanaryPlanePort`, `CanaryAlertPort`, `CanaryPorts`, `PlaneAnswer`, `CanaryRegression`, `CanaryAlertOutcome`, `CanaryRunOutcome`, `parseCanaryGoldenFlag`, `compareCanary`, `runCanary`, and `startCanaryTimer`. `runCanary` calls `compareCanary` and `parityByIntent`.
- `packages/mcp-server/src/canary-parity.ts` exports `IntentParity` and `parityByIntent`.
- `packages/mcp-server/src/capability-routing.ts` exports `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, and `claimVerdict`. No caller is shown.
- `packages/mcp-server/src/capsule.ts` exports capsule constants, `CapsuleError` and related types, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `tombstoneCapsule`, payload parsers/builders, `capsuleExportEvent`, and `capsuleRedactEvent`. No caller is shown.
- `packages/mcp-server/src/cdc-relay.ts` exports `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, and re-exports `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts` exports `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, and `publishJetStream`. `packages/mcp-server/src/chain-bridge-run.ts` calls `resolveEndpoint` and `publishJetStream`.
- `packages/mcp-server/src/chain-bridge.ts` exports chain subjects/timing constants, payload builders, `parseAnchorLine`, `SoonHealthTracker`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcher`, `ChainBridgeCore`, and related types. `packages/mcp-server/src/chain-bridge-run.ts` constructs `ChainBridgeCore` and drives its poll, scan, and anchor methods.
- `packages/mcp-server/src/checkpoint-verify.ts` exports `CHECKPOINT_VERIFY_STATUSES`, `CheckpointVerifyStatus`, lag/leaf defaults, `CheckpointVerifyError`, dependency/result types, `verifyCheckpoint`, and `verifyEventAnchor`.
- `packages/mcp-server/src/clickhouse-migrations.ts` exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, and `migrationProblem`.
- `packages/mcp-server/src/client-registry.ts` exports `readClientSurfaces` and `registeredClients`.
- `packages/mcp-server/src/cognition-runtime.ts` exports `CognitionStats`, `CognitionDeps`, `CONSOLIDATION_WINDOW`, `CognitionRuntime`, and `anyCognition`. `packages/mcp-server/src/cognition-settings.ts` exports `CognitionSettings` and `loadCognitionSettings`.

## Contracts

- `parseGoldenSet` and `loadGoldenSet` return `null` for non-object input, wrong row counts, oversized files, invalid JSON, empty or oversized queries/ids, unknown planes, invalid intents, or anda expectations without `surface`. Ids and queries are trimmed; values are not coerced beyond that.
- `compareCanary` iterates planes in `PARITY_STORES` order, skips `unavailable` planes, counts only the first `k` ids, and treats a missing answer for a query as all expected ids missing. `runCanary` returns `skipped` when disabled, sweeps planes concurrently, publishes an alert only when regressions exist, and returns regressions, unavailable planes, alert outcome, and parity.
- `startCanaryTimer` returns `null` when disabled, skips a tick while one is in flight, catches tick rejections, and calls `unref` on the interval.
- `parityByIntent` groups only rows with `intent`, omits unavailable planes and planes with no expected ids for that intent, dedupes expected ids per row in `scorePlane`, and omits intents with no scored stores.
- Capability parsing returns `{ ok: false, problem }` for invalid JSON, unknown surfaces, unknown fields, invalid tokens, excess capabilities/requirements, or invalid limits. Parsed capabilities and requirements are deduped and sorted. An undeclared profile lacks every requirement; `routeFor` excludes guest surfaces from `undeclared`.
- Capsule export sorts validated records by `id`, rejects empty/duplicate/oversized input with `CapsuleError`, and seals manifest, record bytes, and digest from canonical JSON. Import checks byte size, UTF-8, manifest canonical form, `records_sha256`, count, per-line canonical form/order, record hashes, and Merkle root; it returns `{ ok: false, error }` for `CapsuleError` and rethrows other errors. Tombstoning replaces records with `{ id, content_hash, tombstone }`, preserves manifest `created_at`, `count`, and `root_digest`, and rejects unknown ids.
- `topicForSubject` throws `CdcSubjectError` unless the subject has at least three dot-separated tokens starting with `fabric` and matching the code’s token pattern. `redpandaPublisher` throws `CdcPublishError` when the Redpanda result is not `ok`. `dedupingConsumer` stores dedupe keys in a set capped at `capacity`, with minimum capacity 1.
- `endpointFromUrl` returns `null` for unparseable URLs, unsupported protocols, missing host, or invalid port. `resolveEndpoint` tries `CHAIN_BRIDGE_NATS_URL` then `SUBSTRATE_NATS_URL`, caches only successful resolutions, and returns `null` if neither parses. `publishJetStream` returns `null` for wire-unsafe subject/dedupe keys, socket errors, timeouts, broker errors, or acks lacking string `stream` and numeric `seq`.
- `parseBridgeState` returns `emptyBridgeState` for unparseable or non-object input and drops fields failing its signature, wire-safety, count, slot, timestamp, pending-health, and held-anchor checks. `AnchorDispatcher` serializes publishes through one promise chain, holds later anchors behind the first failed anchor up to `MAX_HELD_ANCHORS`, and `ChainBridgeCore` suppresses concurrent polls/scans.
- `verifyCheckpoint` and `verifyEventAnchor` throw `CheckpointVerifyError` for invalid refs/config, missing events, non-checkpoint payloads in `verifyCheckpoint`, or ref mismatches. Other outcomes are one of `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch` based on stored hash, hour closure, anchors row, leaf/root/proof checks, memo checks, signer checks, and chain-read results.
- `migrationProblem` returns a string for bad ids, empty up/down lists, statements not matching its single-table pattern, semicolons, expand statements that do not only add, contract drops of tables created earlier, or down statements that do not invert up statements; otherwise it returns `null`.
- `readClientSurfaces` returns `null` for unreadable/invalid registries, malformed entries, or an empty filtered result; otherwise it returns sorted unique surfaces excluding `not-installed` and states starting with `dormant`.
- `CognitionRuntime.hintFor` returns `null` when plan hints are disabled; `consolidationRound` returns `null` when off and returns a zero/partial report on read/embed failures caught inside the method; `reinforcementDue` returns `[]` when disabled, when classes are empty/missing, or on caught errors.

## Connections

- `packages/mcp-server/src/canary-golden-set.ts` depends on `node:fs`, `./anda/reliability.ts`, `./brief-recall-intent.ts`, and `./canary-golden.ts`.
- `packages/mcp-server/src/canary-golden.ts` depends on `./docs-freshness.ts`, `./env-flag.ts`, `./anda/reliability.ts`, `./brief-recall-intent.ts`, `./canary-parity.ts`, and `./planes/nats.ts`.
- `packages/mcp-server/src/capability-routing.ts` depends on `./repo-scope.ts` and `./types.ts`.
- `packages/mcp-server/src/capsule.ts` depends on `@​substrate/ledger`, `./event.ts`, `./memory-record.ts`, `./memory-policy.ts`, and `./types.ts`.
- `packages/mcp-server/src/cdc-relay.ts` depends on `./fabric-outbox.ts` and `./planes/redpanda.ts`.
- `packages/mcp-server/src/chain-bridge-run.ts` depends on Node child-process/fs/path/string-decoder modules, `./chain-bridge.ts`, and `./chain-bridge-publisher.ts`.
- `packages/mcp-server/src/checkpoint-verify.ts` depends on `@​substrate/ledger`, `./event.ts`, `./greptime.ts`, `./anchor-quorum.ts`, `./evm-anchor.ts`, `./redact.ts`, `./session-events.ts`, and `./types.ts`.
- `packages/mcp-server/src/clickhouse-migrations.ts` depends on `./recall-telemetry.ts` and `./planes/clickhouse.ts`.
- `packages/mcp-server/src/cognition-runtime.ts` depends on `./anda/port.ts`, calibration/consolidation/class/plan-hint/reinforcement modules, and `./types.ts`.

## Review notes

- Check limit constants and trimming together when changing golden-set, capability, capsule, ClickHouse, or chain-bridge caps; several validators use both count and per-item bounds.
- Preserve ordering assumptions: `PARITY_STORES` order in canary/parity code, id sort in capsules, journal order in `AnchorDispatcher`, and ascending migration ids.
- When changing failure handling, verify the split between thrown errors (`CapsuleError`, `CheckpointVerifyError`, `CdcSubjectError`, `CdcPublishError`) and `null`/status outcomes.
- For chain-bridge changes, inspect dedupe-key inputs, state-file restore filtering, failed-anchor blocking, held-anchor caps, and health-transition persistence as one flow.
- For checkpoint changes, keep chain-read failures separate from ledger disagreements, and keep proof/count/root/signer checks aligned.
- For cognition changes, check mode gating before counters or injected-port calls are reached.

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
