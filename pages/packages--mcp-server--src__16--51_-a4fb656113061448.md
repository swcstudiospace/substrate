<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/51)","sourcesHash":"6d693a099e02b4267cc9d6d3ac5e5a5b97e5a737b04824540dc7fc8acf3f6894","sourceSha":"6503ecdd88a991ddaba7df0c434dcaee0e32dcd9","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/events-stream.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (16/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` normalises, hashes and verifies substrate events, streams and anchors them to external chains, and provides fabric authentication, idempotent consumption and optional analytics planes.

## Interface

- `packages/mcp-server/src/event.ts` exports `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `normalizeEvent`, `normalizeIdentifier`, `StoredEvent`, `parseStoredLine`, `InvalidEventError`, typed-field helpers (`TYPED_FIELDS_MARKER`, `eventTypedFieldsFromEnv`, `typedFieldsOf`), deterministic-id helpers (`deriveEventId`, `deriveBatchEventId`), idempotency helpers (`checkIdempotencyKey`, `checkReplayTs`, `IdempotencyRefusal`, `IDEMPOTENCY_KEY_PATTERN`, `IDEMPOTENCY_PAYLOAD_KEY`, `REPLAY_MAX_FUTURE_MS`), loop-transition validation (`isLoopTransition`, `validateLoopTransition`, `loopTransitionOrdering`, `LoopTransitionRefusal`, `LOOP_PHASES`, `LOOP_TRANSITION_SCHEMA_VERSION`), `stampCorrelation`, chain utilities (`inChainOrder`, `verifyChain`, `isUnchainedHtilEmission`, `orderedLeaves`, `chainLeafCommitment`, `headRecordsFromLeaves`, `compareToAnchoredHead`), steering helpers (`steeringStateTransition`, `scopeRepoId`, `repoScopePrefix`, `steeringSessionPayload`, `nextSteeringSession`) and planning helpers (`planningPathsOf`, `planningIngestTrigger`, `PLANNING_INGEST_ROOTS`). Within the shown code, `normalizeEvent` calls `typedFieldsOf`, `validateLoopTransition` and `deriveEventId`; `compareToAnchoredHead` calls `orderedLeaves`, `chainLeafCommitment` and `inChainOrder`.
- `packages/mcp-server/src/events-stream.ts` exports `streamRefusal`, `StreamSlots`, `openEventStream` and stream bounds `STREAM_POLL_MS`, `STREAM_IDLE_MS`, `STREAM_BATCH`, `STREAM_MAX_BACKLOG_BYTES`, `STREAM_MAX_PER_SURFACE`, `STREAM_MAX_TOTAL`, `STREAM_RETRY_AFTER_S`, `STREAM_NEEDS_SURFACE`.
- `packages/mcp-server/src/evm-anchor.ts` exports `EvmAnchorConfig`, `guardChain`, `evmToggleWarning`, `preflightAutoEvm`, `runEvmAnchorJob`, `verifyEvmAnchor`, `EvmChainEvidence` and timing/scan constants. `runEvmAnchorJob` and `verifyEvmAnchor` internally use `guardChain`.
- `packages/mcp-server/src/extra-planes.ts` exports `composePublish`, `VectorSyncRuntime` and `ExtraPlanes`; `ExtraPlanes.start` constructs planes and `Analytics`, and `withCdc`, `syncRound`, `startVectorSync`, `lagSources`, `snapshots` and `stop` are its public methods. `packages/mcp-server/src/extra-planes-analytics.ts` exports `Analytics`, whose `record`, `recordTool`, `onEmbedded`, `startSink`, `stop` and `stats` are used by `ExtraPlanes`.
- `packages/mcp-server/src/fabric-auth.ts` exports `FabricConfig`, `fabricModeFor`, `anyFabricModeOn`, `anyFabricModeEnforce`, `canonicalJson`, `sha256Hex`, `ed25519Verify`, `verifyCertification`, `buildFabricView`, `FabricViewError`, `loadBiscuitModule`, `setBiscuitModuleForTest`, `verifyFabricCredential`, `FabricViewCache`, `fabricViewCache`, `startedFabricViewCache` and `resolveFabricAuth`. `FabricViewCache.refresh` calls `buildFabricView`; `resolveFabricAuth` calls `verifyFabricCredential`.
- `packages/mcp-server/src/fabric-consumer.ts` exports `FabricConsumer`, `originalMessageId`, `REDRIVE_ID` and retry defaults; `FabricConsumer.consume` is the entry point.

## Contracts

`normalizeEvent` in `packages/mcp-server/src/event.ts` throws `InvalidEventError` for a non-object input, unknown surface or kind, empty summary or invalid `ts`; it redacts and caps fields through `clean`, caps payload strings at 4000, replaces a payload over `MAX_PAYLOAD_BYTES` (16000) with a `_dropped` marker, truncates finite `step` to an integer and defaults `actor` to `agent` unless `human`. `eventHash` hashes every field except `hash`, including `prev`. `verifyChain` recomputes hashes in the order given and reports the first hash or `prev` mismatch. `orderedLeaves` returns `null` for empty event ids, non-64-hex hashes, conflicting duplicate `seq` values or non-contiguous `seq` from 0. `checkIdempotencyKey` accepts only 8–128 characters matching `IDEMPOTENCY_KEY_PATTERN`; `checkReplayTs` refuses a keyed replay without `ts` and any replay more than `REPLAY_MAX_FUTURE_MS` ahead. `validateLoopTransition` throws `LoopTransitionRefusal` on the first missing or invalid required field, phase, `seq`, `wall_ts` or `schema_version`.

`streamRefusal` in `packages/mcp-server/src/events-stream.ts` returns 401 when `surface` is null and 403 when the remote is not loopback or the request is proxied. `StreamSlots.acquire` returns `null` when the per-surface or total cap is reached and releases the per-surface slot if the total acquisition fails. `openEventStream` throws before headers are written if cursor or start resolution fails; after headers, ledger errors skip a tick, idle expiry ends the response, and exceeding `maxBacklogBytes` destroys the socket.

`runEvmAnchorJob` in `packages/mcp-server/src/evm-anchor.ts` returns counts rather than throwing, writes an intent row before sending, reuses a recorded nonce only in the branches shown, and counts reverted or pending transactions separately. `verifyEvmAnchor` returns `EvmChainEvidence` with status `unverified`, `unanchored`, `pending`, `mismatch` or `anchored`, and sets `witnessed` only after the witness endpoint agrees on transaction and receipt fields.

`buildFabricView` in `packages/mcp-server/src/fabric-auth.ts` throws `FabricViewError` on pin, certification, signature, window, registry or snapshot-metadata failures. `verifyFabricCredential` checks snapshot age before parsing the token and returns closed `FabricRefusalReason` values. `resolveFabricAuth` returns legacy resolution when no fabric mode is on; in `enforce` it refuses when token, view or verifier is unavailable. `FabricConsumer.consume` in `packages/mcp-server/src/fabric-consumer.ts` runs claim and handler in one store transaction, retries with capped exponential backoff up to `maxAttempts`, then writes one dead letter and resolves `dead-lettered` instead of throwing for handler failure.

## Connections

`packages/mcp-server/src/event.ts` depends on `node:crypto`, `zod`, `@​substrate/ledger` (`merkleRootHex`), `./env-flag.ts`, `./redact.ts`, `./event-seq.ts` and `./types.ts`. `packages/mcp-server/src/events-stream.ts` depends on `./admission.ts`, `./event-bus.ts`, `./greptime.ts`, `./http-io.ts`, `./redact.ts` and `./types.ts`. `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger`, `./anchor-quorum.ts`, `./checkpoint-verify.ts`, `./env-flag.ts`, `./greptime.ts`, `./planes/plane-kit.ts` and `./redact.ts`, and writes a genesis pin file in `preflightAutoEvm`. `packages/mcp-server/src/extra-planes.ts` and `packages/mcp-server/src/extra-planes-analytics.ts` depend on plane implementations under `./planes/`, `./embedding-sync.ts`, `./embedding-drift.ts`, `./recall-telemetry.ts`, `./tool-telemetry.ts`, `./cdc-relay.ts` and `./vector-collections.ts`. `packages/mcp-server/src/fabric-auth.ts` depends on `node:crypto`, `node:fs`, `node:module`, `node:path`, `node:url`, `./types.ts` and the `@​biscuit-auth/biscuit-wasm` package resolved at runtime. `packages/mcp-server/src/fabric-consumer.ts` depends on `./fabric-outbox.ts` for `FabricStore`/`FabricTx` and on `./redact.ts`.

## Review notes

Check any change to `canonicalJson`, field selection in `eventHash` or the `_typed_v2` write-back in `packages/mcp-server/src/event.ts`, since stored hashes and deterministic ids depend on the exact bytes hashed. Check that reserved payload keys (`IDEMPOTENCY_PAYLOAD_KEY`, `TYPED_FIELDS_MARKER`) cannot be supplied by callers on the paths shown. In `packages/mcp-server/src/events-stream.ts`, check cursor advancement only after a frame is written, cleanup on close/error/shutdown, and that timers are unref'd. In `packages/mcp-server/src/evm-anchor.ts`, check nonce reuse, receipt polling and witness agreement before changing status propagation. In `packages/mcp-server/src/fabric-auth.ts`, check reason-code order in `verifyFabricCredential`, the monotonic guard in `FabricViewCache`, and mode ranking in `resolveFabricAuth`. In `packages/mcp-server/src/fabric-consumer.ts`, check `originalMessageId` handling of redrive ids and that dead-letter writes use the redacted error text.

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
- `packages/mcp-server/src/events-stream.ts`
- `packages/mcp-server/src/evm-anchor.ts`
- `packages/mcp-server/src/extra-planes-analytics.ts`
- `packages/mcp-server/src/extra-planes.ts`
- `packages/mcp-server/src/fabric-auth.ts`
- `packages/mcp-server/src/fabric-consumer.ts`
