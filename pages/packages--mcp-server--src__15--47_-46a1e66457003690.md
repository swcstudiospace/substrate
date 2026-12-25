<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/47)","sourcesHash":"664c9b25156e604d18adf2e9d3fef42bd144dbe0d6c0e262cfb32615203f0367","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-consumer.ts","packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (15/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` normalises and hash-chains events, anchors and verifies hourly roots, runs the transactional outbox and consumer, controls the optional data planes, and provides failure-mode and environment-flag scanning utilities.

## Interface

- `packages/mcp-server/src/event.ts`: `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `normalizeEvent`, `normalizeIdentifier`, `typedFieldsOf`, `eventTypedFieldsFromEnv`, `deriveEventId`, `deriveBatchEventId`, `stampCorrelation`, `StoredEvent`, `parseStoredLine`; idempotency exports `checkIdempotencyKey`, `checkReplayTs`, `IdempotencyRefusal`, `IDEMPOTENCY_KEY_PATTERN`, `IDEMPOTENCY_PAYLOAD_KEY`, `REPLAY_MAX_FUTURE_MS`, `IDEMPOTENCY_RULES`; loop-transition exports `isLoopTransition`, `validateLoopTransition`, `loopTransitionOrdering`, `LOOP_TRANSITION_ACTION`, `LOOP_PHASES`, `LOOP_TRANSITION_SCHEMA_VERSION`, `LoopTransitionRefusal`; chain exports `inChainOrder`, `verifyChain`, `isUnchainedHtilEmission`, `orderedLeaves`, `chainLeafCommitment`, `headRecordsFromLeaves`, `compareToAnchoredHead`; steering and planning exports `steeringStateTransition`, `scopeRepoId`, `repoScopePrefix`, `steeringSessionPayload`, `nextSteeringSession`, `planningPathsOf`, `planningIngestTrigger`. Within the slice, `normalizeEvent` calls `typedFieldsOf`, `validateLoopTransition` when applicable, `normalizedPayload`, and `eventHash`.
- `packages/mcp-server/src/evm-anchor.ts`: `EvmAnchorConfig`, `EvmJobDeps`, `EvmJobResult`, `EvmChainEvidence`, `EvmVerifyDeps`, `EVM_RPC_TIMEOUT_MS`, `EVM_SCAN_BLOCKS`, `guardChain`, `runEvmAnchorJob`, `verifyEvmAnchor`.
- `packages/mcp-server/src/extra-planes.ts` and `packages/mcp-server/src/extra-planes-analytics.ts`: `composePublish`, `ExtraPlanes.start/snapshots/lagSources/withCdc/syncRound/startVectorSync/stop`, `VectorSyncRuntime`; `Analytics.record/onEmbedded/startSink/stop/stats`, `AnalyticsStats`.
- `packages/mcp-server/src/fabric-outbox.ts`: `FabricStore`, `FabricTx`, `OutboxMessage`, `PendingRow`, `DeadLetter`, `Publish`, `FabricOutbox.enqueue/drainOnce/lag/pendingBySubject/existing/transaction`, `MemoryFabricStore`, `PostgresFabricStore`, `postgresFabricTx`, `DEFAULT_DRAIN_BATCH`.
- `packages/mcp-server/src/fabric-consumer.ts`: `FabricConsumer.consume`, `Handler`, `ConsumeResult`, `FabricConsumerOptions`, `DEFAULT_MAX_ATTEMPTS`, `DEFAULT_BASE_DELAY_MS`, `DEFAULT_MAX_DELAY_MS`.
- `packages/mcp-server/src/fabric.ts`: types `LightRagStatus`, `LightRagProbe`, `DocsPlaneStatus`, `DocsPlaneProbe`, `FabricDeps`, `FabricStatus`, `Optimization`, `ComplianceCheck`, `ComplianceReport`, and `REINDEX_COVERAGE_THRESHOLD`; no functions are shown in the given portion.
- `packages/mcp-server/src/failure-modes.ts`: `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, `preflight`, plus `FAILURE_*` and `FAILURE_CLASSES` constants and related types.
- `packages/mcp-server/src/flag-registry-scan.ts`: `ENV_NAME_PREFIXES`, `EnvRead`, `stripComments`, `scanSource`, `scanFiles`, `envReadSources`.

## Contracts

- `canonicalJson` sorts object keys recursively, drops `undefined`, and preserves array order; `eventHash` hashes the event record without `hash`, including `prev`. `verifyChain` recomputes hashes in the supplied order and checks each `prev` against the preceding hash after the first event.
- `normalizeEvent` rejects non-object input, unknown `surface` or `kind`, empty `summary`, invalid `ts`, and invalid `loop.transition` payloads via `InvalidEventError` subclasses. It redacts then caps free-text fields, caps payload strings at 4000 characters, replaces payloads over `MAX_PAYLOAD_BYTES` (16000) with a `_dropped` marker, truncates fractional `step` and maps non-finite `step` to `null`, and defaults `actor` to `agent` unless exactly `human`.
- Idempotency keys must match 8–128 characters from `[A-Za-z0-9._:-]`; keyed replays require `ts` and reject timestamps more than `REPLAY_MAX_FUTURE_MS` ahead. A caller-supplied reserved payload key is stripped; a validated key is appended last after payload normalisation.
- Deterministic and batch ids are `evt_` plus 32 hex characters from SHA-256 over canonical JSON; `extras.id` overrides other id selection.
- `orderedLeaves` returns `null` for empty event ids, non-64-lowercase-hex hashes, conflicting rows for one `seq`, or sequences other than `0..n-1`; duplicate identical leaves collapse.
- `runEvmAnchorJob` returns counts rather than throwing for configuration and send failures shown, writes an intent row before sending, polls receipts, counts reverted final sends as failure, and reuses a nonce only in the branches coded for that purpose. `verifyEvmAnchor` returns `unverified`, `pending`, `unanchored`, `mismatch`, or `anchored` statuses with reasons instead of throwing in the paths shown.
- `FabricOutbox.enqueue` rejects empty `dedupeKey`/`subject` and non-JSON-serialisable payloads; duplicate keys insert once. `drainOnce` validates `batch`, records publish failures, rolls back if `markPublished` throws through the transaction, and returns `claimed/published/failed/shed/deferred`.
- `FabricConsumer` validates `maxAttempts`, claims and runs the handler in one store transaction, retries with capped exponential backoff, and after the final failure writes one dead letter per consumer/key and resolves `dead-lettered`.
- `composePublish` always awaits the primary; a secondary failure is rethrown only when `secondaryMode` is `enforce`, otherwise passed to `onSecondaryError`.
- `parseFailure` rejects unknown classes, messages under four characters, malformed identifiers, and messages with under three letters after placeholder removal.

## Connections

- `packages/mcp-server/src/event.ts` imports `merkleRootHex` and `GraphHeadRecord` from `@​substrate/ledger`, `zod`, `node:crypto`, `./redact.ts`, `./event-seq.ts`, and `./types.ts`.
- `packages/mcp-server/src/evm-anchor.ts` imports EVM, memo, Merkle, and hour helpers from `@​substrate/ledger`, plus `./greptime.ts`, `./planes/plane-kit.ts`, `./redact.ts`, `./anchor-quorum.ts`, and `./checkpoint-verify.ts`.
- `packages/mcp-server/src/extra-planes.ts` depends on `./planes/qdrant.ts`, `./planes/redpanda.ts`, `./planes/clickhouse.ts`, `./embedding-sync.ts`, `./cdc-relay.ts`, `./vector-collections.ts`, `./fabric-outbox.ts`, and `./extra-planes-analytics.ts`; the latter depends on `./embedding-drift.ts`, `./planes/clickhouse.ts`, `./recall-telemetry.ts`, and `./analytics-settings.ts`.
- `packages/mcp-server/src/fabric-outbox.ts` uses Bun `SQL` for `PostgresFabricStore` and structured cloning for `MemoryFabricStore` transaction staging; `packages/mcp-server/src/fabric-consumer.ts` consumes its `FabricStore`/`FabricTx` types.
- `packages/mcp-server/src/failure-modes.ts` uses `node:crypto`, `./gate-precedent.ts`, and `./redact.ts`; `packages/mcp-server/src/flag-registry-scan.ts` uses `node:fs`, `node:path`, and `Bun.Glob`.

## Review notes

- Any change to fields included in `eventHash`, `canonicalJson`, redaction/capping limits, typed-field promotion, or id derivation changes stored hashes or ids; check replay, duplicate, and promotion-on/off cases.
- Check `prev` handling, chain ordering with duplicate `prev` values, forks, cycles, and missing links in `inChainOrder` and `verifyChain`.
- For EVM changes, check nonce reuse, lost-hash scanning bounds, reverted receipts, witness disagreement, and breaker behaviour on primary and witness calls.
- For outbox changes, check transaction rollback, deadline handling, shed-scan cursor persistence, `attempts` versus shed deferrals, and duplicate-key behaviour in both store adapters.
- For plane changes, check null-plane paths, `enforce` versus non-`enforce` secondary failures, overlapping timer guards, and freshness timestamps.
- For scanner changes, check comment stripping, line numbers, destructuring, template prefixes, and exclusion of tests, declaration files, `node_modules`, and `dist`.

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

- `packages/mcp-server/src/event.ts`
- `packages/mcp-server/src/evm-anchor.ts`
- `packages/mcp-server/src/extra-planes-analytics.ts`
- `packages/mcp-server/src/extra-planes.ts`
- `packages/mcp-server/src/fabric-consumer.ts`
- `packages/mcp-server/src/fabric-outbox.ts`
- `packages/mcp-server/src/fabric.ts`
- `packages/mcp-server/src/failure-modes.ts`
- `packages/mcp-server/src/flag-registry-scan.ts`
