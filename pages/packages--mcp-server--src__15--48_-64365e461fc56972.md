<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/48)","sourcesHash":"2cba2dc7e532477ceb1680f5997583be60e0fafdcfd338132aae3a0f9b56c252","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (15/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` normalises and hash-chains events, anchors and verifies hourly roots on a second chain, runs optional data planes and analytics, and provides fabric authentication and idempotent consumption.

## Interface

- `packages/mcp-server/src/event.ts`: `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `typedFieldsOf`, `eventTypedFieldsFromEnv`, `deriveEventId`, `deriveBatchEventId`, `StoredEvent`, `parseStoredLine`, `checkIdempotencyKey`, `checkReplayTs`, `normalizeIdentifier`, `normalizeEvent`, `stampCorrelation`, `isLoopTransition`, `validateLoopTransition`, `loopTransitionOrdering`, `inChainOrder`, `chainLeafCommitment`, `orderedLeaves`, `headRecordsFromLeaves`, `compareToAnchoredHead`, `isUnchainedHtilEmission`, `verifyChain`, plus steering and planning helpers `steeringStateTransition`, `scopeRepoId`, `repoScopePrefix`, `steeringSessionPayload`, `nextSteeringSession`, `planningPathsOf`, `planningIngestTrigger`. Errors: `InvalidEventError`, `IdempotencyRefusal`, `LoopTransitionRefusal`.
- `packages/mcp-server/src/evm-anchor.ts`: `EvmAnchorConfig`, `EvmJobDeps`, `EvmJobResult`, `EvmChainEvidence`, `EvmVerifyDeps`, `guardChain`, `runEvmAnchorJob`, `verifyEvmAnchor`, `EVM_RPC_TIMEOUT_MS`, `EVM_SCAN_BLOCKS`.
- `packages/mcp-server/src/extra-planes.ts` and `packages/mcp-server/src/extra-planes-analytics.ts`: `composePublish`, `ExtraPlanes.start/snapshots/lagSources/withCdc/syncRound/startVectorSync/stop`, `Analytics.record/onEmbedded/startSink/stop/stats`.
- `packages/mcp-server/src/fabric-auth.ts`: `fabricModeFor`, `anyFabricModeOn`, `anyFabricModeEnforce`, `canonicalJson`, `sha256Hex`, `ed25519Verify`, `verifyCertification`, `buildFabricView`, `loadBiscuitModule`, `setBiscuitModuleForTest`, `verifyFabricCredential`, `FabricViewCache`, `fabricViewCache`, `startedFabricViewCache`, `resolveFabricAuth`; error `FabricViewError`.
- `packages/mcp-server/src/fabric-consumer.ts`: `FabricConsumer.consume`, `Handler`, `ConsumeResult`, `DEFAULT_MAX_ATTEMPTS`, `DEFAULT_BASE_DELAY_MS`, `DEFAULT_MAX_DELAY_MS`.

## Contracts

- `normalizeEvent` in `packages/mcp-server/src/event.ts` rejects non-object input, unknown `surface`/`kind`, empty `summary`, and unparseable `ts`; it redacts then caps strings, truncates finite `step`, defaults `actor` to `agent` unless `human`, and computes `hash` over all fields except `hash`, including `prev`. Payload strings are capped recursively; a payload over `MAX_PAYLOAD_BYTES` (16000) is replaced by `{_dropped, _bytes}`. Caller-supplied reserved `_ik` and, when promotion is off, `_typed_v2` are stripped; a validated idempotency key is appended last.
- Idempotency keys must match 8–128 characters of `[A-Za-z0-9._:-]`; keyed replays require `ts` and reject `ts` more than `REPLAY_MAX_FUTURE_MS` ahead. `loop.transition` payloads require named string fields, string-array `evidence_refs`, a phase in `LOOP_PHASES`, non-negative integer `seq`, parseable `wall_ts`, and `schema_version` 1, else `LoopTransitionRefusal`.
- `verifyChain` recomputes each hash and checks sequential `prev`; `inChainOrder` follows `prev` links and appends unlinkable events. `orderedLeaves` returns null for empty/non-string event ids, non-64-hex hashes, conflicting duplicates, or seqs not exactly `0…n-1`. `compareToAnchoredHead` distinguishes `stored-leaves-mismatch`, `first-missing`, and `first-differing`.
- `runEvmAnchorJob` in `packages/mcp-server/src/evm-anchor.ts` writes an intent row before sending, reuses a nonce only as coded, polls receipts, counts `anchored/adopted/pending/failed`, and returns rather than throwing. `verifyEvmAnchor` also returns rather than throwing, yielding `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch`; `witnessed` is set only after a second endpoint agrees on transaction and receipt.
- `buildFabricView` in `packages/mcp-server/src/fabric-auth.ts` throws `FabricViewError` on pin, certification, signature, window, metadata, registry, or duplicate-principal failures. `verifyFabricCredential` refuses stale snapshots (age over caller limit or under -60s), expired or revoked credentials, inactive/unknown principals, and scope exceeding the ceiling. `resolveFabricAuth` lets legacy decide in `shadow`, fabric attribution win on accept in `dual`, and refuses in `enforce` for missing view, stale view, fabric-class refusal, or non-fabric token.
- `FabricConsumer.consume` in `packages/mcp-server/src/fabric-consumer.ts` claims and runs the handler in one store transaction; an existing claim returns `duplicate` without invoking the handler. Failures retry with capped exponential backoff, then write one redacted dead letter and return `dead-lettered`.

## Connections

- `packages/mcp-server/src/event.ts` depends on `@​substrate/ledger` (`merkleRootHex`, `GraphHeadRecord`), `zod`, `node:crypto`, `./redact.ts`, `./event-seq.ts`, and `./types.ts`.
- `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger` EVM/memo/Merkle helpers, `./greptime.ts`, `./planes/plane-kit.ts`, `./anchor-quorum.ts`, `./checkpoint-verify.ts`, and `./redact.ts`.
- `packages/mcp-server/src/extra-planes.ts` depends on `./planes/qdrant.ts`, `./planes/redpanda.ts`, `./planes/clickhouse.ts`, `./cdc-relay.ts`, `./embedding-sync.ts`, `./vector-collections.ts`, `./fabric-outbox.ts`, and `./extra-planes-analytics.ts`; the latter depends on `./embedding-drift.ts`, `./recall-telemetry.ts`, and `./planes/clickhouse.ts`.
- `packages/mcp-server/src/fabric-auth.ts` uses `node:crypto`, `node:fs`, `node:module`, `node:path`, `node:url`, `./types.ts`, and the `@​biscuit-auth/biscuit-wasm` package loaded manually. `packages/mcp-server/src/fabric-consumer.ts` uses `./fabric-outbox.ts` types and `./redact.ts`.

## Review notes

- Any change to fields, ordering, redaction, capping, or `canonicalJson` in `packages/mcp-server/src/event.ts` changes hashes and deterministic/batch ids; check stored-line parsing, `_typed_v2` handling, and replay lookup assumptions.
- Check `prev` handling, fork/cycle behaviour in `inChainOrder`, and seq/contiguity checks when touching chain or leaf code.
- In `packages/mcp-server/src/evm-anchor.ts`, re-check nonce reuse, lost-hash scanning bounds, receipt polling, breaker use on every chain call, and witness agreement before changing status logic.
- In `packages/mcp-server/src/fabric-auth.ts`, preserve refusal reason codes, mode precedence in `resolveFabricAuth`, snapshot monotonic-version guard, and registry-binding requirements for `enforce`.
- In `packages/mcp-server/src/fabric-consumer.ts`, keep claim and handler in the same transaction and verify retry counts, backoff cap, and dead-letter redaction.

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
