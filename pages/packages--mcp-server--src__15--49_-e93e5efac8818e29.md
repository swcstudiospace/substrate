<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/49)","sourcesHash":"91ec14902614bbf4e34c44bcd303e732f1d3489ebdb2cce8092bf15cc710d024","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (15/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice covers event ingest and hash-chain integrity, EVM anchoring, optional data planes with analytics, fabric authentication, and idempotent fabric consumption in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/event.ts` exports `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `normalizeEvent`, `normalizeIdentifier`, `StoredEvent`, `parseStoredLine`, `deriveEventId`, `deriveBatchEventId`, `typedFieldsOf`, `stampCorrelation`, loop-transition validators, `inChainOrder`, `orderedLeaves`, `headRecordsFromLeaves`, `compareToAnchoredHead`, `verifyChain`, and steering/planning helpers. `normalizeEvent` internally calls validation, redaction/capping, `withSeq`, `typedFieldsOf`, and `eventHash`.
- `packages/mcp-server/src/evm-anchor.ts` exports `EvmAnchorConfig`, `EvmJobDeps`, `EvmJobResult`, `runEvmAnchorJob`, `EvmChainEvidence`, `EvmVerifyDeps`, `verifyEvmAnchor`, and `guardChain`; no caller of the job or verifier is shown in the supplied sources.
- `packages/mcp-server/src/extra-planes-analytics.ts` exports `Analytics` and `AnalyticsStats`. `packages/mcp-server/src/extra-planes.ts` constructs `Analytics` in `ExtraPlanes.start`, calls `analytics.startSink`, `analytics.stop`, `analytics.onEmbedded`, `analytics.driftEnabled`, and `analytics.sinkFreshAtMs`; it also exports `composePublish`, `VectorSyncRuntime`, and `ExtraPlanes`.
- `packages/mcp-server/src/fabric-auth.ts` exports mode/config types, `canonicalJson`, `sha256Hex`, `ed25519Verify`, `verifyCertification`, `buildFabricView`, `loadBiscuitModule`, `setBiscuitModuleForTest`, `verifyFabricCredential`, `FabricViewCache`, `fabricViewCache`, `startedFabricViewCache`, and `resolveFabricAuth`, which internally calls `verifyFabricCredential`.
- `packages/mcp-server/src/fabric-consumer.ts` exports `FabricConsumer`, `Handler`, `ConsumeResult`, `FabricConsumerOptions`, and retry defaults; no caller is shown in the supplied sources.

## Contracts

- `normalizeEvent` in `packages/mcp-server/src/event.ts` rejects non-object input, unknown surface/kind, empty summary, and invalid timestamps with `InvalidEventError`; `IdempotencyRefusal` and `LoopTransitionRefusal` subclass it and carry closed rule sets. It redacts then caps free-text fields, caps payload strings, replaces payloads over `MAX_PAYLOAD_BYTES` with a `_dropped` marker, strips a caller-supplied reserved idempotency key before optionally appending the validated key last, and strips a forged `TYPED_FIELDS_MARKER` when typed promotion is off.
- `eventHash` hashes every field except `hash`, including `prev`, via sorted-key `canonicalJson`. `verifyChain` recomputes hashes in the supplied order and returns the first hash or `prev` mismatch. `orderedLeaves` returns `null` for empty event ids, non-64-hex hashes, conflicting duplicate `seq` values, or non-contiguous `seq` from 0. `compareToAnchoredHead` returns `stored-leaves-mismatch`, `first-missing`, or `first-differing` before returning `{ ok: true }`.
- `runEvmAnchorJob` in `packages/mcp-server/src/evm-anchor.ts` writes an intent row before sending, records the transaction hash after sending, and only marks anchored on a succeeded receipt; it returns counts for anchored, adopted, pending, and failed outcomes. `verifyEvmAnchor` returns `unverified`, `pending`, `unanchored`, `mismatch`, or `anchored` evidence and sets `witnessed` only after witness transaction and receipt fields agree.
- `buildFabricView` in `packages/mcp-server/src/fabric-auth.ts` throws `FabricViewError` for pin, certification, signature, window, registry, metadata, future-snapshot, and malformed-registry failures. `verifyFabricCredential` returns refused results with closed reason codes for stale snapshots, parse failure, missing facts, expiry, authorization failure, unknown/inactive principals, revocation, surface/operation mismatch, and ceiling widening. `FabricViewCache.refresh` keeps the previous view on failure and rejects older version/issued-at replacements except when the current view is future-dated.
- `FabricConsumer.consume` in `packages/mcp-server/src/fabric-consumer.ts` claims and runs the handler inside one store transaction, returns `duplicate` without running the handler when the claim fails, retries failures with capped exponential backoff, and after `maxAttempts` writes a redacted dead letter and returns `dead-lettered`. The constructor throws `RangeError` unless `maxAttempts` is a positive integer.

## Connections

- `packages/mcp-server/src/event.ts` depends on `@​substrate/ledger` for `merkleRootHex` and `GraphHeadRecord`, on `zod`, and on sibling `env-flag.ts`, `redact.ts`, `event-seq.ts`, and `types.ts`.
- `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger` chain/memo helpers and types, `greptime.ts` row/client types, `anchor-quorum.ts`, `checkpoint-verify.ts`, `planes/plane-kit.ts`, and `redact.ts`.
- `packages/mcp-server/src/extra-planes.ts` depends on Qdrant, Redpanda, and ClickHouse plane starters, `embedding-sync.ts`, `cdc-relay.ts`, `fabric-outbox.ts`, `fabric/lag.ts`, `fabric/status.ts`, `vector-collections.ts`, and `extra-planes-analytics.ts`; the latter depends on `embedding-drift.ts`, `planes/clickhouse.ts`, and `recall-telemetry.ts`.
- `packages/mcp-server/src/fabric-auth.ts` depends only on Node built-ins, biscuit-wasm loaded at runtime, and `SURFACES`/`Surface` from `types.ts`. `packages/mcp-server/src/fabric-consumer.ts` depends on `FabricStore`/`FabricTx` types from `fabric-outbox.ts` and `redact.ts`.

## Review notes

- Check any change to `canonicalJson`, field sets, redaction, caps, or `prev` handling in `packages/mcp-server/src/event.ts` against stored-event parsing, deterministic/batch id derivation, leaf commitments, and `verifyChain`, since these all hash the same normalized shape.
- Check typed-field promotion for the marker, payload write-back limits, reserved-key stripping, and deterministic-id stability when promotion toggles.
- Check EVM changes for intent-before-send ordering, nonce reuse/adoption branches, receipt polling, breaker use on every chain call, and witness agreement before `witnessed` is set.
- Check fabric changes for exact refusal ordering and reason codes, snapshot monotonicity, registry binding in enforce mode, and the stricter-mode selection in `resolveFabricAuth`.
- Check plane changes for null-plane behaviour, non-overlapping timers, secondary publish failure handling by mode, and freshness timestamps only being set on caught-up or completed sink rounds.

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
- `packages/mcp-server/src/fabric-auth.ts`
- `packages/mcp-server/src/fabric-consumer.ts`
