<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/51)","sourcesHash":"7d6e63f5b62feca2c820793bcf12af6cfae37d3e28b952fabdde289b23c45470","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/events-stream.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (16/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` normalises and hash-chains substrate events, streams them, anchors and verifies hourly roots, runs optional data planes, and verifies fabric credentials and idempotent consumption.

## Interface

- `packages/mcp-server/src/event.ts`: exports `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `normalizeEvent`, `normalizeIdentifier`, `StoredEvent`, `parseStoredLine`, `deriveEventId`, `deriveBatchEventId`, `typedFieldsOf`, `eventTypedFieldsFromEnv`, `checkIdempotencyKey`, `checkReplayTs`, `stampCorrelation`, loop-transition validators (`isLoopTransition`, `validateLoopTransition`, `loopTransitionOrdering`), chain helpers (`inChainOrder`, `verifyChain`, `chainLeafCommitment`, `orderedLeaves`, `headRecordsFromLeaves`, `compareToAnchoredHead`, `isUnchainedHtilEmission`), and steering/planning helpers (`steeringStateTransition`, `scopeRepoId`, `repoScopePrefix`, `steeringSessionPayload`, `nextSteeringSession`, `planningPathsOf`, `planningIngestTrigger`); errors `InvalidEventError`, `IdempotencyRefusal`, `LoopTransitionRefusal`.
- `packages/mcp-server/src/events-stream.ts`: exports `streamRefusal`, `StreamSlots`, `openEventStream`, and constants `STREAM_NEEDS_SURFACE`, `STREAM_POLL_MS`, `STREAM_IDLE_MS`, `STREAM_BATCH`, `STREAM_MAX_BACKLOG_BYTES`, `STREAM_MAX_PER_SURFACE`, `STREAM_MAX_TOTAL`, `STREAM_RETRY_AFTER_S`.
- `packages/mcp-server/src/evm-anchor.ts`: exports `EvmAnchorConfig`, `guardChain`, `evmToggleWarning`, `preflightAutoEvm`, `runEvmAnchorJob`, `verifyEvmAnchor`, plus timeout/scan constants.
- `packages/mcp-server/src/extra-planes.ts`: exports `composePublish`, `ExtraPlanes` (`start`, `snapshots`, `lagSources`, `withCdc`, `syncRound`, `startVectorSync`, `stop`), and `VectorSyncRuntime`.
- `packages/mcp-server/src/extra-planes-analytics.ts`: exports `Analytics` (`record`, `onEmbedded`, `driftEnabled`, `startSink`, `stop`, `stats`) and `AnalyticsStats`.
- `packages/mcp-server/src/fabric-auth.ts`: exports `FabricConfig`, `FabricMode`, mode helpers, `canonicalJson`, `sha256Hex`, `ed25519Verify`, `verifyCertification`, `buildFabricView`, `FabricViewError`, Biscuit loading (`loadBiscuitModule`, `setBiscuitModuleForTest`), `verifyFabricCredential`, `FabricViewCache`, `fabricViewCache`, `startedFabricViewCache`, and `resolveFabricAuth`.
- `packages/mcp-server/src/fabric-consumer.ts`: exports `FabricConsumer.consume`, `originalMessageId`, `REDRIVE_ID`, retry defaults, and `ConsumeResult`/`ConsumedMessage` types.

## Contracts

- In `packages/mcp-server/src/event.ts`, `normalizeEvent` rejects non-object input, unknown `surface`/`kind`, empty `summary`, and unparseable `ts`; it truncates fractional `step`, defaults `actor` to `agent` unless `human`, redacts then caps text via `clean`, caps payload strings and replaces payloads over `MAX_PAYLOAD_BYTES` with a `_dropped` marker. `eventHash` hashes the record without `hash` but including `prev`. `verifyChain` recomputes each hash and checks sequential `prev`. Idempotency and loop-transition violations throw subclasses of `InvalidEventError` carrying closed rule sets; typed-field promotion is gated by `extras.typedFields` and the `_typed_v2` marker is stripped when promotion is off.
- In `packages/mcp-server/src/events-stream.ts`, `streamRefusal` returns 401 for null surface before 403 for non-loopback or proxied callers. `openEventStream` throws before headers on cursor/start resolution failure, returns without opening if the socket closed during setup, and after headers skips failed poll ticks without ending the stream; it ends on idle timeout, shutdown, close/error, or backlog over the bound.
- In `packages/mcp-server/src/evm-anchor.ts`, `runEvmAnchorJob` writes an intent row before sending, reuses or adopts by nonce/hash checks, counts `anchored`/`adopted`/`pending`/`failed`, and sets `refused` for unusable configuration. `verifyEvmAnchor` returns status objects (`unverified`, `pending`, `unanchored`, `mismatch`, `anchored`) rather than throwing for ledger/chain read failures shown in the code.
- In `packages/mcp-server/src/fabric-auth.ts`, `buildFabricView` throws `FabricViewError` on pin, certification, signature, window, registry, or metadata failures; `verifyFabricCredential` returns ordered refusal reasons including `snapshot-stale`, `expired`, `credential-revoked`, and `scope-widens-ceiling`. In `packages/mcp-server/src/fabric-consumer.ts`, claim and handler share one transaction; failures retry with capped exponential backoff, then write one dead letter and resolve `dead-lettered`.

## Connections

- `packages/mcp-server/src/event.ts` depends on `@​substrate/ledger` (`merkleRootHex`, `GraphHeadRecord`), `zod`, `node:crypto`, `./env-flag.ts`, `./redact.ts`, `./event-seq.ts`, and `./types.ts`.
- `packages/mcp-server/src/events-stream.ts` depends on `./admission.ts`, `./event-bus.ts`, `./greptime.ts`, `./http-io.ts`, `./redact.ts`, and `./types.ts`.
- `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger` EVM/anchor helpers, `./greptime.ts`, `./planes/plane-kit.ts`, `./anchor-quorum.ts`, `./checkpoint-verify.ts`, `./env-flag.ts`, and `./redact.ts`.
- `packages/mcp-server/src/extra-planes.ts` and `packages/mcp-server/src/extra-planes-analytics.ts` depend on plane implementations under `./planes/`, `./embedding-sync.ts`, `./cdc-relay.ts`, `./recall-telemetry.ts`, `./embedding-drift.ts`, and settings modules.
- `packages/mcp-server/src/fabric-auth.ts` uses `node:crypto`, `node:fs`, WASM loaded from `@​biscuit-auth/biscuit-wasm`, and `./types.ts`; `packages/mcp-server/src/fabric-consumer.ts` uses `./fabric-outbox.ts` store transactions and `./redact.ts`.

## Review notes

- Check any field added to the hashed event body, either `canonicalJson` implementation, identifier cleaning, payload capping/redaction order, or id derivation: these change stored hashes, chain verification, or dedupe identity.
- Check stream cursor resolution, `LEDGER_START`, idle/backlog bounds, and cleanup paths for leaked timers or writes after close.
- Check EVM adopt-before-send ordering, nonce reuse branches, receipt polling, and witness agreement before changing verdict precedence. Check fabric mode ranking, stale-view handling, and registry binding before changing `resolveFabricAuth`.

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
