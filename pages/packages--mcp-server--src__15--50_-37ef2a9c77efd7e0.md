<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/50)","sourcesHash":"7ced893c2daa006d0cf2f7d8f5fa3870b7f130843d7f639b0e09776220455222","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/events-stream.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (15/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase normalises, chains, streams, anchors, and authorises substrate events and their supporting data planes.

## Interface

`packages/mcp-server/src/event.ts` exports `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `deriveEventId`, `deriveBatchEventId`, `StoredEvent`, `parseStoredLine`, `normalizeEvent`, `normalizeIdentifier`, `stampCorrelation`, `checkIdempotencyKey`, `checkReplayTs`, loop-transition validators, `inChainOrder`, `verifyChain`, leaf/head comparison helpers, steering-session helpers, and planning-ingest triggers. `packages/mcp-server/src/events-stream.ts` exports `streamRefusal`, `StreamSlots`, `openEventStream`, and stream bound constants; its header states the route itself is in `server.ts`. `packages/mcp-server/src/evm-anchor.ts` exports `guardChain`, `evmToggleWarning`, `runEvmAnchorJob`, and `verifyEvmAnchor`. `packages/mcp-server/src/extra-planes.ts` exports `composePublish` and `ExtraPlanes`; `packages/mcp-server/src/extra-planes-analytics.ts` exports `Analytics`. `packages/mcp-server/src/fabric-auth.ts` exports fabric mode/config helpers, `canonicalJson`, `sha256Hex`, `ed25519Verify`, `verifyCertification`, `buildFabricView`, Biscuit loading hooks, `verifyFabricCredential`, `FabricViewCache`, `fabricViewCache`, `startedFabricViewCache`, and `resolveFabricAuth`. `packages/mcp-server/src/fabric-consumer.ts` exports `FabricConsumer` and retry defaults.

## Contracts

In `packages/mcp-server/src/event.ts`, `eventHash` hashes every field except `hash`, including `prev`; `canonicalJson` recursively sorts object keys and preserves array order. `normalizeEvent` throws `InvalidEventError` for non-object input, unknown surface/kind, missing summary, or invalid `ts`; it redacts and caps fields and payloads, replaces oversized payloads with a `_dropped` marker, strips caller-supplied reserved idempotency and typed-field marker keys, and computes the hash after normalisation. `checkIdempotencyKey` and `checkReplayTs` throw `IdempotencyRefusal` with closed rule names; `validateLoopTransition` throws `LoopTransitionRefusal` on the first contract violation. `verifyChain` recomputes hashes and checks sequential `prev` linkage. `parseStoredLine` returns `null` for invalid JSON or schema mismatch.

In `packages/mcp-server/src/events-stream.ts`, `streamRefusal` returns 401 without a surface, then 403 for non-loopback or proxied callers, otherwise `null`. `StreamSlots.acquire` enforces per-surface and total caps and returns an idempotent release or `null`. `openEventStream` throws before headers if cursor/start resolution fails; after headers, ledger errors skip a tick, idle connections are ended, and excessive `writableLength` destroys the socket.

In `packages/mcp-server/src/evm-anchor.ts`, `runEvmAnchorJob` returns counts and `refused` state rather than throwing from its outer flow; it writes an intent row before sending, reuses a nonce only under the coded conditions, and settles only on a succeeded receipt. `verifyEvmAnchor` returns `EvmChainEvidence` with `unverified`, `pending`, `unanchored`, `mismatch`, or `anchored` status and sets `witnessed` only when the witness agrees on the mined transaction.

In `packages/mcp-server/src/fabric-auth.ts`, `buildFabricView` throws `FabricViewError` for pin, certification, signature, window, metadata, registry, or list failures. `verifyFabricCredential` checks snapshot age before parsing the token, then expiry, authorisation, principal status, revocation, surface, operation, and ceiling. In `packages/mcp-server/src/fabric-consumer.ts`, `consume` claims and handles in one store transaction, retries with capped exponential backoff, then writes one redacted dead letter and resolves `dead-lettered`.

## Connections

`packages/mcp-server/src/event.ts` depends on `@​substrate/ledger`, `zod`, `node:crypto`, `Bun.CryptoHasher`, and local `env-flag.ts`, `redact.ts`, `event-seq.ts`, and `types.ts`. `packages/mcp-server/src/events-stream.ts` depends on local admission, event-bus, Greptime, HTTP, redaction, and type modules. `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger` EVM helpers plus local quorum, checkpoint, Greptime, plane-breaker, and redaction modules. The extra-planes files depend on Qdrant, Redpanda, ClickHouse, CDC, embedding, vector-collection, fabric-outbox, and analytics modules. `packages/mcp-server/src/fabric-auth.ts` uses Node crypto/filesystem/module APIs, the Biscuit WASM package, and local surface types. `packages/mcp-server/src/fabric-consumer.ts` depends on the fabric store transaction API and `redact.ts`.

## Review notes

Check any change to hashed fields, `canonicalJson`, identifier cleaning, payload key ordering, deterministic-ID inputs, or typed-field promotion against chain verification and replay behaviour. Check stream changes for listener registration before awaits, cursor capture before headers, timer cleanup, and backlog handling. Check EVM changes for intent-before-send ordering, nonce reuse, receipt handling, breaker use, and witness disagreement. Check fabric changes for canonical-JSON byte compatibility, snapshot/registry binding, stale/future snapshot handling, mode precedence in `resolveFabricAuth`, and unknown-surface handling. Check consumer changes for claim-plus-handler atomicity, duplicate counting, backoff bounds, and dead-letter replacement.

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
