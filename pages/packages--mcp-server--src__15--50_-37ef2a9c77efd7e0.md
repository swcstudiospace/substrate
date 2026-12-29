<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/50)","sourcesHash":"ce55975d879e538ab5eab6d8667d45b452c1933ff4eb7af1bd16e16eec93f973","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/events-stream.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (15/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` normalizes and hash-chains substrate events, streams them to clients, anchors hourly roots on an EVM chain, runs optional extra planes, and verifies fabric credentials and idempotent message consumption.

## Interface

- `packages/mcp-server/src/event.ts` exports `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `normalizeEvent`, `normalizeIdentifier`, `verifyChain`, `inChainOrder`, `StoredEvent`, `parseStoredLine`, `InvalidEventError`, plus idempotency helpers (`checkIdempotencyKey`, `checkReplayTs`, `IdempotencyRefusal`, `IDEMPOTENCY_RULES`), typed-field helpers (`typedFieldsOf`, `TYPED_FIELDS_MARKER`, `eventTypedFieldsFromEnv`), deterministic-id helpers (`deriveEventId`, `deriveBatchEventId`), loop-transition validation (`validateLoopTransition`, `isLoopTransition`, `loopTransitionOrdering`, `LoopTransitionRefusal`), chain-leaf helpers (`orderedLeaves`, `headRecordsFromLeaves`, `compareToAnchoredHead`, `chainLeafCommitment`), steering helpers (`steeringStateTransition`, `nextSteeringSession`, `scopeRepoId`, `repoScopePrefix`, `steeringSessionPayload`), and planning-trigger helpers (`planningPathsOf`, `planningIngestTrigger`).
- `packages/mcp-server/src/events-stream.ts` exports `streamRefusal`, `StreamSlots`, `openEventStream`, and bounds constants `STREAM_POLL_MS`, `STREAM_IDLE_MS`, `STREAM_BATCH`, `STREAM_MAX_BACKLOG_BYTES`, `STREAM_MAX_PER_SURFACE`, `STREAM_MAX_TOTAL`, `STREAM_RETRY_AFTER_S`.
- `packages/mcp-server/src/evm-anchor.ts` exports `EvmAnchorConfig`, `guardChain`, `evmToggleWarning`, `preflightAutoEvm`, `runEvmAnchorJob`, `verifyEvmAnchor`, and related result/evidence types.
- `packages/mcp-server/src/extra-planes.ts` exports `ExtraPlanes` and `composePublish`; `packages/mcp-server/src/extra-planes-analytics.ts` exports `Analytics` and `AnalyticsStats`.
- `packages/mcp-server/src/fabric-auth.ts` exports `FabricConfig`, `FabricView`, `FabricViewCache`, `fabricViewCache`, `startedFabricViewCache`, `buildFabricView`, `verifyCertification`, `verifyFabricCredential`, `resolveFabricAuth`, `loadBiscuitModule`, `setBiscuitModuleForTest`, `canonicalJson`, `sha256Hex`, `ed25519Verify`, `FabricViewError`, and mode helpers.
- `packages/mcp-server/src/fabric-consumer.ts` exports `FabricConsumer`, `originalMessageId`, `REDRIVE_ID`, and attempt/delay defaults.

## Contracts

- `normalizeEvent` in `packages/mcp-server/src/event.ts` throws `InvalidEventError` for non-object input, unknown surface/kind, empty summary, or invalid `ts`; it redacts and bounds text fields, caps payload strings and total payload bytes (replacing oversized payloads with a `_dropped` marker), truncates fractional `step` to an integer or `null`, defaults `actor` to `agent` unless `human`, and computes `hash` over all fields except `hash` itself, including `prev`.
- Loop transitions are validated inside `normalizeEvent`: `validateLoopTransition` throws `LoopTransitionRefusal` with a rule from `LOOP_TRANSITION_RULES` on missing/bad fields, unknown phase, negative or non-integer `seq`, unparseable `wall_ts`, or wrong `schema_version`.
- `checkIdempotencyKey` returns `null` for absent keys and throws `IdempotencyRefusal` for non-string or malformed keys; `checkReplayTs` throws for a keyed replay missing `ts` or stamped more than `REPLAY_MAX_FUTURE_MS` ahead.
- `verifyChain` recomputes each hash and checks `prev` linkage, returning the first broken event id and reason; `inChainOrder` follows `prev` links and appends unlinked events at the end. `orderedLeaves` returns `null` on duplicate-seq disagreement, empty event ids, non-64-hex hashes, or non-contiguous seqs; `compareToAnchoredHead` distinguishes `stored-leaves-mismatch`, `first-differing`, and `first-missing`.
- `streamRefusal` returns 401 when surface is `null`, else 403 when the remote is not loopback or the request is proxied, else `null`. `openEventStream` throws before headers are written if cursor resolution fails, returns silently if the socket closed during setup, skips a tick on ledger errors after headers, ends on idle timeout, and destroys the response when unflushed bytes exceed the backlog bound.
- `runEvmAnchorJob` in `packages/mcp-server/src/evm-anchor.ts` returns counts with `refused` set for unusable configuration, writes an intent row before sending, reuses or adopts prior sends by nonce, and counts reverted or unmined sends as failed/pending. `verifyEvmAnchor` returns an `EvmChainEvidence` status (`unverified`, `pending`, `unanchored`, `mismatch`, `anchored`) instead of throwing, with `witnessed` true only when a witness endpoint reports the same mined transaction.
- `buildFabricView` throws `FabricViewError` on any pin, certification, signature, window, registry, or metadata failure; `verifyFabricCredential` returns typed refusal reasons in a fixed check order (staleness, signature, facts, expiry, principal status, revocation, surface, operation, ceiling). `FabricConsumer.consume` returns `applied`, `duplicate`, or `dead-lettered`, running claim and handler in one transaction and retrying with capped exponential backoff before writing one dead letter.

## Connections

- `packages/mcp-server/src/event.ts` depends on `@​substrate/ledger` (`merkleRootHex`, `GraphHeadRecord`), `zod`, `node:crypto`, and local `env-flag.ts`, `redact.ts`, `event-seq.ts`, `types.ts`.
- `packages/mcp-server/src/events-stream.ts` depends on local `admission.ts`, `event-bus.ts`, `greptime.ts`, `http-io.ts`, `redact.ts`, `types.ts`, and `node:http` types.
- `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger` EVM and memo helpers, `node:fs`/`node:path`, and local `anchor-quorum.ts`, `checkpoint-verify.ts`, `env-flag.ts`, `greptime.ts`, `planes/plane-kit.ts`, `redact.ts`.
- `packages/mcp-server/src/extra-planes.ts` and `packages/mcp-server/src/extra-planes-analytics.ts` depend on local plane modules (`planes/qdrant.ts`, `planes/redpanda.ts`, `planes/clickhouse.ts`, `planes/plane-kit.ts`, `planes/plane-settings.ts`), `embedding-sync.ts`, `embedding-drift.ts`, `cdc-relay.ts`, `fabric-outbox.ts`, `fabric/lag.ts`, `fabric/status.ts`, `vector-collections.ts`, `recall-telemetry.ts`, and `analytics-settings.ts`.
- `packages/mcp-server/src/fabric-auth.ts` depends on `node:crypto`, `node:fs`, `node:module`, `node:path`, `node:url`, local `types.ts`, and the `@​biscuit-auth/biscuit-wasm` package loaded manually at runtime; `packages/mcp-server/src/fabric-consumer.ts` depends on `fabric-outbox.ts` store types and `redact.ts`.

## Review notes

- In `packages/mcp-server/src/event.ts`, check that any new envelope or typed field is included consistently in `StoredEvent`, `normalizeEvent`, `eventHash` inputs, and deterministic-id derivation, and that reserved payload keys (`IDEMPOTENCY_PAYLOAD_KEY`, `TYPED_FIELDS_MARKER`) cannot be forged by callers.
- Check redaction-then-truncation ordering in `clean` and payload capping, and that `normalizeIdentifier` is used for every value later queried by session, graph, or repo.
- In `packages/mcp-server/src/events-stream.ts`, verify cursor resolution, cleanup on close/error/idle, and backlog destruction still leave no interval or bus subscription behind, and that per-surface and total slot caps are both released exactly once.
- In `packages/mcp-server/src/evm-anchor.ts`, verify nonce reuse, adoption, and resend paths cannot double-send, that no chain-read failure is reported as `mismatch`, and that RPC URLs and caller values stay out of logged errors.
- In `packages/mcp-server/src/fabric-auth.ts`, verify refusal-reason ordering, mode precedence in `resolveFabricAuth`, snapshot monotonicity and registry-binding behaviour in `FabricViewCache`, and that enforce paths fail closed when view, verifier, or credential is absent.
- In `packages/mcp-server/src/fabric-consumer.ts`, verify claim-plus-handler atomicity, redrive id unwrapping, backoff bounds, and that dead-letter writes update rather than duplicate.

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
