<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/50)","sourcesHash":"211204e1bf881b86eb3e08f312d772a73e9abe4f23aa01f3e0bf3ad4cfa9ea86","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/events-stream.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (15/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module normalizes, hashes and chains substrate events, and provides event streaming, EVM anchoring, auxiliary data planes, fabric authentication and idempotent consumption.

## Interface

- `packages/mcp-server/src/event.ts` exports `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `normalizeEvent`, `normalizeIdentifier`, `StoredEvent`, `parseStoredLine`, `deriveEventId`, `deriveBatchEventId`, `typedFieldsOf`, `checkIdempotencyKey`, `checkReplayTs`, loop-transition validators, `inChainOrder`, `verifyChain`, chain-leaf/head helpers, steering-session helpers and planning-ingest helpers. No external caller is shown in the provided source except internal uses such as `normalizeEvent` calling `validateLoopTransition` and `typedFieldsOf`.
- `packages/mcp-server/src/events-stream.ts` exports `streamRefusal`, `StreamSlots`, `openEventStream` and stream bound constants.
- `packages/mcp-server/src/evm-anchor.ts` exports `EvmAnchorConfig`, `EvmJobDeps`, `EvmJobResult`, `guardChain`, `runEvmAnchorJob`, `EvmChainEvidence`, `EvmVerifyDeps` and `verifyEvmAnchor`.
- `packages/mcp-server/src/extra-planes-analytics.ts` exports `Analytics` with `record`, `onEmbedded`, `startSink`, `stop` and `stats`.
- `packages/mcp-server/src/extra-planes.ts` exports `composePublish`, `VectorSyncRuntime` and `ExtraPlanes` with `start`, `snapshots`, `lagSources`, `withCdc`, `syncRound`, `startVectorSync` and `stop`.
- `packages/mcp-server/src/fabric-auth.ts` exports fabric mode helpers, `canonicalJson`, `sha256Hex`, `ed25519Verify`, `verifyCertification`, `buildFabricView`, `loadBiscuitModule`, `verifyFabricCredential`, `FabricViewCache`, `fabricViewCache`, `startedFabricViewCache` and `resolveFabricAuth`.
- `packages/mcp-server/src/fabric-consumer.ts` exports `Handler`, `ConsumeResult`, `FabricConsumerOptions`, attempt/delay constants and `FabricConsumer.consume`.

## Contracts

- `normalizeEvent` in `packages/mcp-server/src/event.ts` rejects non-object input, unknown `surface` or `kind`, empty `summary` and unparseable `ts` with `InvalidEventError`. It redacts and caps fields, derives `ts` as ISO time, truncates finite `step` to an integer or stores `null`, maps `actor` to `human` only for exact `"human"`, and computes `hash` over all fields except `hash`, including `prev`.
- `canonicalJson` in `packages/mcp-server/src/event.ts` sorts object keys recursively, preserves array order and omits `undefined` object values. The separate `canonicalJson` in `packages/mcp-server/src/fabric-auth.ts` instead rejects non-finite numbers and non-JSON values.
- Payload normalization caps strings, replaces payloads over `MAX_PAYLOAD_BYTES` with a `_dropped` marker, strips a caller-supplied reserved idempotency key before optionally appending a validated key, and strips a forged typed-fields marker when typed promotion is off.
- `checkIdempotencyKey` accepts `undefined`/`null` as no key and otherwise requires the exported 8–128 character pattern; `checkReplayTs` rejects a missing keyed replay timestamp and timestamps more than `REPLAY_MAX_FUTURE_MS` ahead. `IdempotencyRefusal` and `LoopTransitionRefusal` extend `InvalidEventError`.
- `validateLoopTransition` requires specified string fields, string-array `evidence_refs`, a phase in `LOOP_PHASES`, non-negative integer `seq`, parseable `wall_ts` and schema version `1`.
- `verifyChain` recomputes each hash and checks each non-initial `prev`. `orderedLeaves` returns `null` for empty event ids, non-64-hex hashes, conflicting duplicate sequence rows or non-contiguous sequences starting at 0.
- `streamRefusal` returns 401 when `surface` is `null`, then 403 for non-loopback or proxied requests. `StreamSlots.acquire` returns `null` when the per-surface or total cap is full.
- `openEventStream` throws before headers are written when cursor or start resolution fails; after headers, ledger poll errors skip that tick. It ends on idle timeout and destroys the response when `writableLength` exceeds the backlog bound.
- `runEvmAnchorJob` returns counted results instead of throwing, writes an intent row before sending, reuses a nonce only in the code paths shown, and counts reverted final sends as failures. `verifyEvmAnchor` returns `unverified`, `pending`, `unanchored`, `mismatch` or `anchored` evidence rather than throwing.
- `ExtraPlanes.syncRound` returns `null` without Qdrant and catches sync errors. `composePublish` rethrows a secondary failure only in `enforce` mode.
- `buildFabricView` throws `FabricViewError` for pin, certification, signature, window, registry and metadata failures. `verifyFabricCredential` refuses stale snapshots, expired credentials, unknown or inactive principals, revoked credentials, surface/operation mismatches and scope widening.
- `FabricConsumer.consume` runs claim and handler in one store transaction, retries with capped exponential backoff, then writes one dead letter and returns `dead-lettered`.

## Connections

- `packages/mcp-server/src/event.ts` depends on `@​substrate/ledger`, `zod`, `node:crypto`, `./env-flag.ts`, `./redact.ts`, `./event-seq.ts` and `./types.ts`.
- `packages/mcp-server/src/events-stream.ts` depends on `./admission.ts`, `./event-bus.ts`, `./greptime.ts`, `./http-io.ts`, `./redact.ts` and `./types.ts`.
- `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger`, `./anchor-quorum.ts`, `./checkpoint-verify.ts`, `./greptime.ts`, `./planes/plane-kit.ts` and `./redact.ts`.
- `packages/mcp-server/src/extra-planes.ts` and `packages/mcp-server/src/extra-planes-analytics.ts` depend on plane implementations under `./planes/`, embedding, CDC, telemetry, drift and analytics-settings modules.
- `packages/mcp-server/src/fabric-auth.ts` uses Node crypto/filesystem/module APIs, a manually loaded `@​biscuit-auth/biscuit-wasm` module and `./types.ts`.
- `packages/mcp-server/src/fabric-consumer.ts` depends on the `FabricStore`/`FabricTx` types from `./fabric-outbox.ts` and `./redact.ts`.

## Review notes

- Check any field added to, removed from or renamed in the hashed event body, because `eventHash`, deterministic ids and anchored leaves all derive from that shape.
- Check changes to redaction-before-capping, payload replacement, reserved `_ik` placement and the typed-fields marker: `normalizeEvent` ordering determines the stored bytes that are hashed.
- Check both `canonicalJson` implementations together; they differ on `undefined` values and non-finite numbers.
- Check stream cursor handling for unknown ids, empty ledgers, missing rows, idle close and backlog destruction, and check that timers and bus subscriptions are released by `cleanup`.
- Check EVM nonce reuse, lost-hash scanning, receipt polling and witness agreement paths separately; a read failure must remain distinct from `mismatch` in the returned evidence.
- Check fabric mode precedence in `resolveFabricAuth`, especially unknown surfaces, `token-signature-invalid`, `snapshot-stale`, dual/enforce refusals and registry-binding requirements.
- Check plane-disabled paths: constructors and snapshots use `null` planes, and `Analytics` only creates its inserter and sink when Redpanda, ClickHouse and settings are all present.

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
