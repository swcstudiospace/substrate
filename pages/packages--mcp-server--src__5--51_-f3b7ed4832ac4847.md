<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/51)","sourcesHash":"4759e4aa40aa5c06908ba737c381b3cef867203416f3b3874948923dec32dd2d","sourceSha":"ced5ee01e5ac29110fb32c89ba7cb2315867fc1e","sources":["packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts","packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/claude-mem-governance.ts","packages/mcp-server/src/clickhouse-migrations.ts"]} -->
# packages/mcp-server/src (5/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This collection in `packages/mcp-server/src` implements recall canaries, capability routing, memory-capsule export and redaction, CDC and chain-bridge publishing, checkpoint-anchor verification, claude-mem governance filtering, and ClickHouse migration validation.

## Interface

- `packages/mcp-server/src/canary-golden-set.ts` exports `GOLDEN_SET_MAX_BYTES`, `GOLDEN_SET_MAX_ROWS`, `GOLDEN_SET_MAX_IDS`, `GoldenSet`, `parseGoldenSet`, and `loadGoldenSet`.
- `packages/mcp-server/src/canary-golden.ts` exports `RECALL_ALERT_SUBJECT`, `CANARY_TOP_K`, `CanaryPlane`, `CanaryGoldenRow`, `CanaryPlanePort`, `CanaryAlertPort`, `CanaryPorts`, `PlaneAnswer`, `CanaryRegression`, `CanaryAlertOutcome`, `CanaryRunOutcome`, `parseCanaryGoldenFlag`, `compareCanary`, `runCanary`, and `startCanaryTimer`.
- `packages/mcp-server/src/canary-parity.ts` exports `IntentParity` and `parityByIntent`, which `runCanary` calls to produce its `parity` field.
- `packages/mcp-server/src/capability-routing.ts` exports `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, and `claimVerdict`.
- `packages/mcp-server/src/capsule.ts` exports capsule constants, `CapsuleError` with `CapsuleRule`, entry, manifest, import, export, and redaction types, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `tombstoneCapsule`, and the export/redact payload parsers and event builders.
- `packages/mcp-server/src/cdc-relay.ts` exports `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, and `dedupingConsumer`.
- `packages/mcp-server/src/chain-bridge-publisher.ts` exports `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, and `publishJetStream`.
- `packages/mcp-server/src/chain-bridge.ts` exports subject and timing constants, payload builders, `parseAnchorLine`, `SoonHealthTracker`, `emptyBridgeState`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcher`, and `ChainBridgeCore`.
- `packages/mcp-server/src/chain-bridge-run.ts` has no exports in the shown source; it wires `ChainBridgeCore`, `resolveEndpoint`, and `publishJetStream` to timers, journal processes, RPC fetch, and signal handlers.
- `packages/mcp-server/src/checkpoint-verify.ts` exports verify statuses, defaults, `CheckpointVerifyError`, dependency and result types, `verifyCheckpoint`, and `verifyEventAnchor`.
- `packages/mcp-server/src/claude-mem-governance.ts` exports `CLAUDE_MEM_WITHHELD_IDS_ENV`, `parseClaudeMemWithheldIds`, `ClaudeMemGovernance`, `claudeMemProjectScope`, and `filterClaudeMemItemsForServing`.
- `packages/mcp-server/src/clickhouse-migrations.ts` exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, and `migrationProblem`.

## Contracts

`parseGoldenSet` returns `null` for any shape violation, including empty or oversized rows, unknown planes, empty expected lists, invalid intent, oversized strings, or a missing `surface` when any row expects `anda`. `loadGoldenSet` also returns `null` on missing, non-file, oversized, unreadable, or non-JSON input. `runCanary` returns `{ state: "skipped", reason: "off" }` without calling planes when disabled, treats unavailable planes as producing no regressions, compares only the first `k` ids, and publishes at most one alert when regressions exist. `parityByIntent` omits unlabelled rows, unavailable planes, and planes with no expected ids.

`parseCapabilityRegistry` and `requirementsOf` return `ParseOutcome` failures instead of skipping invalid entries; profiles are deduplicated and sorted, and `claimVerdict` allows empty requirements or a declared profile containing every requirement. Capsule export and redaction throw `CapsuleError` for invalid records, duplicate ids, empty input, unknown redaction ids, size overflow, or changed Merkle root, while `importCapsule` returns typed failures for `CapsuleError` and rethrows other errors. CDC subject mapping throws `CdcSubjectError` outside `fabric.<​table>.<​op>`, and `redpandaPublisher` throws `CdcPublishError` when the plane result is not `ok`. `publishJetStream` returns `null` for unsafe framing, connection or acknowledgement failure, timeout, broker error, or an acknowledgement without stream and sequence. Checkpoint verification throws `CheckpointVerifyError` for bad references, bad configuration, missing events, non-checkpoint events, or reference mismatch; other outcomes are returned as `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch`. In `filterClaudeMemItemsForServing`, a broken withholding configuration returns an empty list. `migrationProblem` returns the first violated migration rule as a string, or `null`.

## Connections

The canary files depend on `PARITY_STORES` from `packages/mcp-server/src/anda/reliability.ts`, recall intents from `packages/mcp-server/src/brief-recall-intent.ts`, `withDeadline`, `envFlag`, and the NATS plane type. Capability routing depends on `ParseOutcome` and surface types. Capsules depend on `@​substrate/ledger`, `canonicalJson`, memory-record hashing, and memory-policy kinds. CDC depends on the outbox `Publish` type and Redpanda plane types. The chain bridge depends on Node networking, TLS, child processes, filesystem state files, and its publisher and core modules. Checkpoint verification depends on `@​substrate/ledger`, event hashing, Greptime anchor rows, quorum and EVM types, redaction, and session-event parsing. Claude-mem governance depends on memory-scope authorization and the claude-mem plane item type. ClickHouse migrations depend on recall telemetry DDL and the ClickHouse table prefix.

## Review notes

Check limit, trimming, ordering, and fail-closed changes in golden-set, capability, capsule, and migration validation. Check that unavailable planes, malformed plane answers, and expired deadlines cannot become regressions. Preserve capsule canonical-byte, digest, record-order, content-hash, and redaction-root checks. Review chain-bridge changes for dedupe-key stability, failed-anchor blocking, held-anchor bounds, health-transition ordering, state-file tolerance, and timer overlap guards. Review checkpoint changes for the distinction between caller errors, `unverified`, and `mismatch`, especially when dependency reads fail.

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
- `packages/mcp-server/src/clickhouse-migrations.ts`
