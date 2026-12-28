<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/49)","sourcesHash":"3b417ea14d23c707589a3fc234f3d28d9b6d76c95b48a3f10a6d003d2f482ea3","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (15/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` normalizes and hash-chains events, anchors hourly roots to an EVM chain, runs optional data planes and analytics, verifies fabric credentials, and provides an idempotent message consumer.

## Interface

- `packages/mcp-server/src/event.ts` exports `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `normalizeEvent`, `normalizeIdentifier`, `verifyChain`, `inChainOrder`, `parseStoredLine` and `StoredEvent`, typed-field helpers `typedFieldsOf`, `eventTypedFieldsFromEnv` and `TYPED_FIELDS_MARKER`, deterministic-ID helpers `deriveEventId` and `deriveBatchEventId`, idempotency helpers `checkIdempotencyKey`, `checkReplayTs`, `IDEMPOTENCY_KEY_PATTERN`, `IDEMPOTENCY_PAYLOAD_KEY` and `REPLAY_MAX_FUTURE_MS`, loop-transition helpers `isLoopTransition`, `validateLoopTransition`, `loopTransitionOrdering`, `LOOP_TRANSITION_ACTION`, `LOOP_PHASES` and `LOOP_TRANSITION_SCHEMA_VERSION`, chain-leaf helpers `chainLeafCommitment`, `orderedLeaves`, `headRecordsFromLeaves` and `compareToAnchoredHead`, `isUnchainedHtilEmission`, steering helpers `steeringStateTransition`, `scopeRepoId`, `repoScopePrefix`, `steeringSessionPayload` and `nextSteeringSession`, and planning helpers `planningPathsOf` and `planningIngestTrigger`. Internal code calls `normalizeEvent` as the path that validates loop transitions before storage.
- `packages/mcp-server/src/evm-anchor.ts` exports `EvmAnchorConfig`, `EvmJobDeps`, `EvmJobResult`, `EvmChainEvidence`, `EvmVerifyDeps`, `EVM_RPC_TIMEOUT_MS`, `EVM_SCAN_BLOCKS`, `guardChain`, `runEvmAnchorJob` and `verifyEvmAnchor`.
- `packages/mcp-server/src/extra-planes.ts` exports `composePublish`, `VectorSyncRuntime` and `ExtraPlanes` with `start`, `snapshots`, `lagSources`, `withCdc`, `syncRound`, `startVectorSync` and `stop`; `packages/mcp-server/src/extra-planes-analytics.ts` exports `AnalyticsStats` and `Analytics` with `record`, `onEmbedded`, `driftEnabled`, `startSink`, `stop` and `stats`, constructed by `ExtraPlanes.start`.
- `packages/mcp-server/src/fabric-auth.ts` exports `FabricConfig`, `FabricView`, `FabricViewError`, `FabricViewCache`, `canonicalJson`, `sha256Hex`, `ed25519Verify`, `verifyCertification`, `buildFabricView`, `loadBiscuitModule`, `setBiscuitModuleForTest`, `verifyFabricCredential`, `fabricModeFor`, `anyFabricModeOn`, `anyFabricModeEnforce`, `fabricViewCache`, `startedFabricViewCache` and `resolveFabricAuth`.
- `packages/mcp-server/src/fabric-consumer.ts` exports `Handler`, `ConsumeResult`, `FabricConsumerOptions`, `DEFAULT_MAX_ATTEMPTS`, `DEFAULT_BASE_DELAY_MS`, `DEFAULT_MAX_DELAY_MS` and `FabricConsumer.consume`.

## Contracts

- `packages/mcp-server/src/event.ts`: `canonicalJson` sorts object keys recursively, drops `undefined` values and preserves array order; `eventHash` hashes every field except `hash`, including `prev`. `normalizeEvent` throws `InvalidEventError` for a non-object event, unknown `surface` or `kind`, empty `summary`, or unparseable `ts`; it truncates fractional `step`, defaults `actor` to `agent` unless `human`, redacts and caps strings, caps payload strings at 4000 characters, and replaces a payload over `MAX_PAYLOAD_BYTES` (16000) with a `_dropped` marker. With typed fields off it strips a caller-supplied `TYPED_FIELDS_MARKER`; with them on it stamps the marker and derived fields. `checkIdempotencyKey` and `checkReplayTs` throw `IdempotencyRefusal`; `validateLoopTransition` throws `LoopTransitionRefusal` on the first contract violation. `verifyChain` recomputes hashes in the order given and reports the first hash or `prev` mismatch. `orderedLeaves` returns `null` for duplicate-seq disagreement, malformed hashes, empty event ids, or non-contiguous sequence numbers starting at 0.
- `packages/mcp-server/src/evm-anchor.ts`: `runEvmAnchorJob` returns counts instead of throwing, writes an intent row before sending, reuses a recorded nonce only in the branches shown, and counts reverted or unfound transactions as failures or pending. `verifyEvmAnchor` returns `unverified`, `pending`, `unanchored`, `mismatch` or `anchored` evidence; read failures produce `unverified`, and `witnessed` is set only after the witness endpoint agrees on transaction and receipt fields.
- `packages/mcp-server/src/fabric-auth.ts`: `buildFabricView` throws `FabricViewError` for pin, certification, signature, window, registry or metadata failures; `verifyFabricCredential` returns typed refusal reasons including `snapshot-stale`, `expired`, `credential-revoked` and `scope-widens-ceiling`. `resolveFabricAuth` returns the legacy result when no mode is on, audits in shadow, admits either path in dual, and refuses in enforce when no credential, view or verifier is available.
- `packages/mcp-server/src/fabric-consumer.ts`: `FabricConsumer` throws `RangeError` for a non-positive-integer `maxAttempts`; `consume` claims and runs the handler in one store transaction, returns `duplicate` without running the handler when already claimed, retries with capped exponential backoff, and after the final failure writes one dead letter with a redacted error and returns `dead-lettered`.

## Connections

- `packages/mcp-server/src/event.ts` depends on `@​substrate/ledger` for `merkleRootHex` and `GraphHeadRecord`, `zod` for `StoredEvent`, `node:crypto` for random ids, and local `env-flag.ts`, `redact.ts`, `event-seq.ts` and `types.ts`.
- `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger` EVM and memo helpers, local `greptime.ts` row types, `planes/plane-kit.ts` breaker type, `anchor-quorum.ts`, `checkpoint-verify.ts` and `redact.ts`; chain and process execution go through injected `EvmRpc` and `Runner` in `EvmJobDeps`.
- `packages/mcp-server/src/extra-planes.ts` depends on plane starters in `planes/qdrant.ts`, `planes/redpanda.ts` and `planes/clickhouse.ts`, plus `cdc-relay.ts`, `embedding-sync.ts`, `vector-collections.ts`, `fabric-outbox.ts` and `Analytics`; `packages/mcp-server/src/extra-planes-analytics.ts` depends on `recall-telemetry.ts`, `embedding-drift.ts` and `planes/clickhouse.ts`.
- `packages/mcp-server/src/fabric-auth.ts` uses `node:crypto`, `node:fs`, `node:module`, `node:path` and `node:url` to verify ed25519 signatures and manually instantiate the `@​biscuit-auth/biscuit-wasm` module; `packages/mcp-server/src/fabric-consumer.ts` depends only on `fabric-outbox.ts` store types and `redact.ts`.

## Review notes

- Check any change to field sets, ordering, redaction or caps in `packages/mcp-server/src/event.ts` against `eventHash`, `deriveEventId` and stored-line parsing, since hashed bytes and deterministic ids change together.
- Check `extras.typedFields`, `extras.seq`, `extras.id` and idempotency handling in `normalizeEvent` for payload-key ordering and marker stripping in both modes.
- Check nonce reuse, receipt polling and breaker use in `runEvmAnchorJob`, and keep `verifyEvmAnchor` read-failure paths returning `unverified` rather than `mismatch`.
- Check mode precedence and audit fields in `resolveFabricAuth`, especially enforce, stale-view and unknown-surface branches; check claim, retry and dead-letter behaviour in `FabricConsumer.consume` through the injected store transaction.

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
