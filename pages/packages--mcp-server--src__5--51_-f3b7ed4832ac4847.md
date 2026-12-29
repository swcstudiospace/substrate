<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/51)","sourcesHash":"480c036dca8297b3c10ab920deb519a00c45ce8c8a818aafdc5c31df20645f6c","sourceSha":"e363fee199f9ddf268a5952d9d48d66c1cd9f398","sources":["packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts","packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/chain-bridge-publisher.ts","packages/mcp-server/src/chain-bridge-run.ts","packages/mcp-server/src/chain-bridge.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/claude-mem-governance.ts","packages/mcp-server/src/clickhouse-migrations.ts"]} -->
# packages/mcp-server/src (5/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements recall canaries, capability routing, memory capsules, change relaying, chain bridging, checkpoint verification, claude-mem governance, and ClickHouse migration checks.

## Interface

- `packages/mcp-server/src/canary-golden-set.ts`: exports `GOLDEN_SET_MAX_BYTES`, `GOLDEN_SET_MAX_ROWS`, `GOLDEN_SET_MAX_IDS`, `GoldenSet`, `parseGoldenSet`, and `loadGoldenSet` for validating and reading an operator-supplied golden set.
- `packages/mcp-server/src/canary-golden.ts`: exports `RECALL_ALERT_SUBJECT`, `CANARY_TOP_K`, `CanaryPlane`, `CanaryGoldenRow`, `CanaryPlanePort`, `CanaryAlertPort`, `CanaryPorts`, `PlaneAnswer`, `CanaryRegression`, `CanaryAlertOutcome`, `CanaryRunOutcome`, `parseCanaryGoldenFlag`, `compareCanary`, `runCanary`, and `startCanaryTimer`.
- `packages/mcp-server/src/canary-parity.ts`: exports `IntentParity` and `parityByIntent`, called by `runCanary` in `packages/mcp-server/src/canary-golden.ts`.
- `packages/mcp-server/src/capability-routing.ts`: exports `CAPABILITY_REGISTRY_ENV`, `CAPABILITY_MODES`, `CapabilityMode`, `CAPABILITY_MAX_PER_SURFACE`, `CAPABILITY_MAX_REQUIRES`, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `RankedSurface`, `Routing`, `routeFor`, `ClaimVerdict`, and `claimVerdict`.
- `packages/mcp-server/src/capsule.ts`: exports capsule constants, `CapsuleError`, record and manifest types, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `tombstoneCapsule`, payload parsers, and event builders `buildCapsuleExportEvent`, `capsuleExportEvent`, `buildCapsuleRedactEvent`, and `capsuleRedactEvent`.
- `packages/mcp-server/src/cdc-relay.ts`: exports `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, `dedupingConsumer`, and `ProduceRecord`.
- `packages/mcp-server/src/chain-bridge-publisher.ts`: exports `NatsEndpoint`, `endpointFromUrl`, `buildHeaderBlock`, `isWireSafe`, `resetCachedEndpoint`, `resolveEndpoint`, `infoEntitlesCredential`, `PubAck`, and `publishJetStream`.
- `packages/mcp-server/src/chain-bridge-run.ts`: exports nothing in the shown source; it wires timers, journal and RPC calls, state persistence, signals, and `ChainBridgeCore` at process level.
- `packages/mcp-server/src/chain-bridge.ts`: exports subjects, timing constants, payload builders, `parseAnchorLine`, `SoonHealthTracker`, `parseBridgeState`, `eventsAfterCursor`, `AnchorDispatcher`, and `ChainBridgeCore`.
- `packages/mcp-server/src/checkpoint-verify.ts`: exports `CHECKPOINT_VERIFY_STATUSES`, lag and leaf limits, `CheckpointVerifyError`, dependency and result types, `verifyCheckpoint`, and `verifyEventAnchor`.
- `packages/mcp-server/src/claude-mem-governance.ts`: exports `CLAUDE_MEM_WITHHELD_IDS_ENV`, `parseClaudeMemWithheldIds`, `ClaudeMemGovernance`, `claudeMemProjectScope`, and `filterClaudeMemItemsForServing`.
- `packages/mcp-server/src/clickhouse-migrations.ts`: exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, and `migrationProblem`.

## Contracts

- `parseGoldenSet` returns `null` for non-record input, empty or oversized row sets, invalid queries, unknown planes, empty or oversized id lists, invalid intents, or an anda expectation without a valid surface; `loadGoldenSet` also returns `null` for missing, non-file, oversized, unreadable, or non-JSON files.
- `compareCanary` skips unavailable planes, uses only the first `k` ids, preserves plane and golden order, and reports expected ids absent from the top set; `runCanary` returns `skipped` when disabled, sweeps planes concurrently, publishes an alert only when regressions exist, and maps publish results to `published`, `skipped`, `failed`, or `unwired`.
- `parityByIntent` excludes unlabelled rows, unavailable planes, and planes with no expected ids for an intent.
- Capability parsing reports problems through `ParseOutcome` rather than skipping invalid registry entries, requirements, or tokens; `claimVerdict` allows empty requirements and otherwise requires a declared profile containing every requirement.
- Capsule validation throws `CapsuleError` with `rule` and `path`; `importCapsule` converts `CapsuleError` to `{ ok: false, error }`. Export rejects empty and duplicate-id record sets, import checks canonical form, ordering, counts, record hashes, `records_sha256`, and Merkle root, and redaction preserves `root_digest` or throws.
- `topicForSubject` throws `CdcSubjectError` unless the subject has at least three lowercase tokens starting with `fabric`; `redpandaPublisher` throws `CdcPublishError` when the plane result is not ok.
- `publishJetStream` returns `null` for wire-unsafe subjects or dedupe keys, timeouts, socket errors, broker errors, malformed acknowledgements, and credential-gate failures in `infoEntitlesCredential`.
- `parseBridgeState` falls back to `emptyBridgeState` for unparseable or non-object input and drops persisted values failing its signature, wire-safety, count, slot, timestamp, and queue caps.
- `verifyCheckpoint` and `verifyEventAnchor` throw `CheckpointVerifyError` for invalid refs, config, missing events, mismatched returned events, or non-checkpoint payloads; other outcomes are returned as `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch`.
- `filterClaudeMemItemsForServing` returns an empty array when `withholdingBroken` is true and drops withheld ids before scope checks.
- `migrationProblem` returns a string for invalid ids, missing statements, non-`substrate_*` targets, semicolons, non-inverse down statements, disallowed expand changes, or specified contract restrictions, and `null` otherwise.

## Connections

- The canary files depend on `PARITY_STORES` from `packages/mcp-server/src/anda/reliability.ts`, `RECALL_INTENTS` from `packages/mcp-server/src/brief-recall-intent.ts`, `withDeadline` from `packages/mcp-server/src/docs-freshness.ts`, `envFlag` from `packages/mcp-server/src/env-flag.ts`, and the `NatsPlane` publish shape from `packages/mcp-server/src/planes/nats.ts`.
- `packages/mcp-server/src/capsule.ts` depends on `@​substrate/ledger`, `canonicalJson` from `packages/mcp-server/src/event.ts`, memory record and policy helpers, and shared types.
- `packages/mcp-server/src/cdc-relay.ts` depends on the outbox `Publish` type and the Redpanda plane types.
- The chain bridge files depend on Node `net`, `tls`, `crypto`, `child_process`, `fs`, `path`, and `string_decoder`, plus injected publish, fetch, state, and log functions.
- `packages/mcp-server/src/checkpoint-verify.ts` depends on `@​substrate/ledger`, event hashing, Greptime anchor rows, session-event parsing, and redaction.
- `packages/mcp-server/src/claude-mem-governance.ts` depends on memory-scope authorization and the claude-mem plane item type.
- `packages/mcp-server/src/clickhouse-migrations.ts` depends on recall telemetry DDL and the ClickHouse table prefix.

## Review notes

- Check golden-set limits, trimming, plane names, intent handling, and the surface requirement whenever parsing changes.
- Check canary deadline handling, first-result-per-query handling, unavailable-plane accounting, alert dedupe inputs, parity grouping, and timer overlap handling.
- Check capability token patterns, deduplication, sorting, guest-surface handling, and undeclared-surface behaviour in routing and claim decisions.
- Check capsule canonical bytes, key allowlists, hash and root verification, record ordering, size limits, and redaction idempotence.
- Check CDC subject parsing, entity-key precedence, publish failure propagation, lag clamping, and bounded dedupe eviction.
- Check bridge endpoint parsing, credential gating, wire-safety checks, acknowledgement parsing, state restoration bounds, anchor ordering and holding, failed-anchor retry and skip paths, and health transition persistence.
- Check checkpoint hour selection, ingest-lag and anchor-lag boundaries, leaf limits, memo and signer checks, and which failures produce `unverified` rather than `mismatch`.
- Check withheld-id trimming, project-to-scope mapping, caller normalization, registered versus unregistered scope branches, and migration statement inversion rules.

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
