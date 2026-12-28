<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/50)","sourcesHash":"8953e7a8aec4c63deaae3bca9258d576b85ea3227f0c13dda49b6a06627d40d9","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts","packages/mcp-server/src/event.ts","packages/mcp-server/src/events-stream.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts"]} -->
# packages/mcp-server/src (15/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the MCP server's event vocabulary and ingest-time normalisation, plus event streaming, EVM anchoring, and the optional Qdrant/Redpanda/ClickHouse planes.

Interface

- `packages/mcp-server/src/event-sources.ts` exports `EVENT_SOURCES`, `SILENT_SOURCES`, `SurfaceRule`, `EventSource`, and `SilentSource`. Each `EventSource` row carries `id`, `phase`, `kind`, `surface`, optional `actions`/`runtime`, `carriesRepo`, `periodic`, and a `sample()` returning a deterministic `EventInput` with no `ts`.
- `packages/mcp-server/src/event.ts` exports `normalizeEvent`, `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `deriveEventId`, `deriveBatchEventId`, `checkIdempotencyKey`, `checkReplayTs`, idempotency and loop-transition constants/refusals, `validateLoopTransition`, `loopTransitionOrdering`, `inChainOrder`, `verifyChain`, `orderedLeaves`, `headRecordsFromLeaves`, `compareToAnchoredHead`, `chainLeafCommitment`, `isUnchainedHtilEmission`, `stampCorrelation`, `typedFieldsOf`, steering helpers, and planning-ingest helpers.
- `packages/mcp-server/src/event-stream.ts` exports stream settings parsing, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `dragonflyStreamBackend`, `StreamBackendError`, and ring-size/read bounds.
- `packages/mcp-server/src/events-stream.ts` exports `streamRefusal`, `StreamSlots`, `openEventStream`, and SSE poll/idle/batch/backlog constants.
- `packages/mcp-server/src/evm-anchor.ts` exports `guardChain`, `evmToggleWarning`, `runEvmAnchorJob`, and `verifyEvmAnchor`.
- `packages/mcp-server/src/extra-planes.ts` exports `composePublish` and `ExtraPlanes`; `packages/mcp-server/src/extra-planes-analytics.ts` exports `Analytics`.

Contracts

- `normalizeEvent` in `packages/mcp-server/src/event.ts` throws `InvalidEventError` for non-object input, unknown `surface`/`kind`, empty `summary`, or invalid `ts`. It redacts before truncating, caps summary/fields/payload strings, replaces payloads over `MAX_PAYLOAD_BYTES` with a `_dropped` marker, truncates fractional `step`, and computes `hash` over all fields except `hash`, including `prev`.
- Idempotency keys must match 8–128 characters from `[A-Za-z0-9._:-]`; caller-supplied reserved payload keys are stripped and a validated key is appended last. Keyed replays require `ts` and refuse timestamps more than 24 hours ahead.
- Loop transitions are validated in `normalizeEvent` before storage; missing/invalid fields throw `LoopTransitionRefusal` with a closed rule set.
- `packages/mcp-server/src/event-stream.ts` accepts only `\d+-\d+` positions, counts 1–100, skips malformed XRANGE entries, closes the Redis connection after a failed command, and performs no automatic retry.
- `packages/mcp-server/src/events-stream.ts` refuses anonymous streams with 401 and non-loopback/proxied callers with 403, caps streams at 8 per surface and 64 total, closes idle connections, and destroys connections exceeding the backlog cap.
- `packages/mcp-server/src/evm-anchor.ts` writes an intent row before sending, adopts only transactions matching sender, nonce, self-recipient, zero value, and memo calldata, and returns counted results instead of throwing from `runEvmAnchorJob` and `verifyEvmAnchor`.

Connections

- `packages/mcp-server/src/event-sources.ts` imports only types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/event.ts` depends on `@​substrate/ledger`, `zod`, redaction, environment flags, and sequence stamping.
- Streaming files depend on Bun's `RedisClient`, Greptime cursor APIs, admission slots, HTTP loopback checks, and the event bus.
- `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger` EVM helpers, Greptime anchor tables, and plane circuit breakers.
- Extra-plane files depend on plane implementations, embedding sync, CDC relay, telemetry sink, ClickHouse insertion, and drift detection.

Review notes

- Check new `EVENT_SOURCES` rows for consistency among `kind`, resolved `surface`, `actions`, `runtime`, `carriesRepo`, `periodic`, and `sample()` output; check `SILENT_SOURCES` rows remain non-emitting.
- Treat changes to `canonicalJson`, hash inputs, ID derivation, redaction/capping order, or payload marker handling as chain- and replay-compatibility changes.
- Check stream cursor, gap, backlog, and slot-release paths on disconnect, idle timeout, and ledger failure.
- Check EVM nonce reuse, lost-hash recovery, reverted transactions, witness disagreement, and breaker behaviour separately; unreadable chain or ledger state must not become a mismatch verdict.
- Check plane mode handling in `composePublish`, especially swallowed secondary failures versus `enforce`, and verify disabled planes construct nothing.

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

- `packages/mcp-server/src/event-sources.ts`
- `packages/mcp-server/src/event-stream.ts`
- `packages/mcp-server/src/event.ts`
- `packages/mcp-server/src/events-stream.ts`
- `packages/mcp-server/src/evm-anchor.ts`
- `packages/mcp-server/src/extra-planes-analytics.ts`
- `packages/mcp-server/src/extra-planes.ts`
