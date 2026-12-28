<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/49)","sourcesHash":"a4603c4fa23dde83141e696597b186bd4a056964ed9644c2db0d0260a11b18ca","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (14/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements integrity, ordering, delivery-reliability, and announcement mechanisms for substrate events.

## Interface

- `packages/mcp-server/src/event-attest.ts`: `ATTEST_MAX_IDS` (50), `ATTESTATION_TYPE`, `eventSignFromEnv`, `Attestation`, `eventIntact`, `attestationBody`, `parseIds`/`IdsParse`.
- `packages/mcp-server/src/event-buffer.ts`: `EventBuffer` (`enqueue`, `drain`, `drainSession`, `abandonAll`, `applyTransition`, `getGaps`, `lastSeqOf`, `tipOf`, `find`, `stats`), its `DeadLetterStore` (`add`, `list`, `get`, `remove`, `depth`, `evicted`, `durable`), and constants `DEFAULT_EVENT_BUFFER_MAX`, `DEFAULT_EVENT_BUFFER_MAX_ATTEMPTS`, `DEFAULT_DEAD_LETTER_MAX`, `EVENT_DRAIN_TICK_MS`, `DEAD_LETTER_CAUSES`.
- `packages/mcp-server/src/event-dead-letter.ts`: a separate `DeadLetterStore` (`record`, `records`, `depth`, `durable`), `DEAD_LETTER_REASONS`/`DeadLetterReason`, `StoredDeadLetter`, `DeadLetterCandidate`.
- `packages/mcp-server/src/event-bus.ts`: `createEventBus` returning `MeasuredEventBus | null`, `EventBus`/`EventBusClient`/`EventBusStats`, `EVENT_BUS_CHANNEL`, `MAX_HINT_BYTES`, `RECONNECT_MIN_MS`/`MAX`, `PUBLISH_DEADLINE_MS`.
- `packages/mcp-server/src/event-gate.ts`: `parseEventGateMode`, `gateScanText`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, `defectPayload`, `EVENT_GATE_ACTION`, `GATE_SCAN_MAX_CHARS`.
- `packages/mcp-server/src/event-schema.ts`: `PAYLOAD_SCHEMAS`, `parseEventSchemaMode`, `checkPayload`, `schemaDigest`, `schemaRefuses`, `schemaRefusalText`, `schemaDefectPayload`, `unregisteredPair`, `describeSchemas`.
- `packages/mcp-server/src/event-seq.ts`: `EVENT_SEQ_KEY`, `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, `seqReport`.
- `packages/mcp-server/src/event-outbox.ts`: `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `announcement`, `planSweep`, `newStats`, sweep constants.
- `packages/mcp-server/src/event-stream.ts`: `eventStreamFromEnv`, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `dragonflyStreamBackend`, `StreamBackendError`, stream limits.
- `packages/mcp-server/src/event-id.ts`: `eventIdDeterministicFromEnv`. `packages/mcp-server/src/event-sources.ts`: typed tables `EVENT_SOURCES` and `SILENT_SOURCES` with `EventSource`/`SilentSource`/`SurfaceRule`. External callers are not in the given sources.

## Contracts

- `eventIntact` recomputes `eventHash` over the event without `hash` and compares to the stored value; `attestationBody` copies `id/hash/surface/session_id/kind/ts/prev` with `signature: null`. `parseIds` requires an array of 1–50 strings matching `evt_[0-9a-f]{32}` and deduplicates.
- `EventBuffer.enqueue` dead-letters as `overflow` at `max` and as `exhausted` at `maxAttempts`; `drain` delivers in insertion order, blocks a session after a non-due or transient entry, stops the pass on `held` without incrementing attempts, and on `refused` or exhausted attempts dead-letters that entry plus remaining same-session entries as `chain-blocked`. `abandonAll` dead-letters all parked entries as `abandoned`.
- `EventBuffer.applyTransition` throws `TypeError` for keys failing `IDEMPOTENCY_KEY_PATTERN`, returns the first result for a duplicate key without re-running `apply`, applies only `seq == last+1` (then drains buffered successors), buffers and flags higher seqs, and flags lower/equal seqs as `replayed_seq`; gap `missing` is capped at 100 and the per-graph gap log at 1,000.
- The buffer's `DeadLetterStore` evicts the oldest record over `max` (minimum 1) and increments `evictions`; the `event-dead-letter.ts` store has no size cap in the shown code, assigns `dlq_` ids, and holds records in memory when file append fails.
- `event-bus.ts` `publish` serialises only `v,id,kind,surface,graph_id,ts`, drops messages over 1,024 UTF-8 bytes, races publish against 2,000 ms, and returns `false` on failure or after `stop`; `parseHint` rejects oversize, non-JSON, or schema-mismatched messages. Reconnect delay doubles from 1,000 ms to 30,000 ms and stale-generation callbacks are ignored.
- `event-gate.ts` and `event-schema.ts`: unknown modes map to `off`; refusal occurs only in `enforce` mode — gate on scanner failure or any rule, schema only for a registered `(kind,action)` pair that fails validation. Gate scan text is truncated to 262,144 chars; schema issues are capped at 10 as `path: code`.
- `event-seq.ts`: `withSeq` overwrites the seq key (wrapping non-object payloads under `_payload`); `seqOf` accepts only non-negative integers; `seqReport` starts a run at 0, ends a run at an unnumbered event, and records gaps otherwise.
- `event-stream.ts`: positions must match `\d{1,16}-\d{1,16}`, counts must be 1–100 (default 50), `maxLen` is clamped to 100–1,000,000 (default 10,000), and `parseRange` skips entries lacking string `id/kind/ts`.

## Connections

These files depend on `./types.ts` (`SubstrateEvent`, `EventInput`), `./event.ts` (`eventHash`, `IDEMPOTENCY_KEY_PATTERN`, `parseStoredLine`, `StoredEvent`), `./env-flag.ts`, `./outbox-file.ts` (`OutboxFile`, `outboxBackoffMs`), `./docs-ingest.ts` (`findingRules`), `./redact.ts`, `./cache.ts` and `./deadline.ts`, `zod`, `node:crypto`/`node:fs`/`node:path`, and in `event-stream.ts` Bun's `RedisClient`.

## Review notes

Check changes to hash inputs in `eventIntact`/`attestationBody`, id validation in `parseIds`, and any new `DeadLetterCause` against `DEAD_LETTER_CAUSES` in both dead-letter stores (the duplicate `DeadLetterStore` name is a confusion risk). Verify buffer caps, attempt/backoff accounting, and session-chain blocking in `drain`/`drainSession`, and that transition buffering respects `max` while gap flags are retained. For bus and stream changes, check byte limits, deadline handling, generation/reconnect logic, and position parsing. For gate/schema/seq changes, check mode parsing, refusal conditions, issue/text truncation, and that defect payloads copy only the bounded fields present in the code.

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

- `packages/mcp-server/src/event-attest.ts`
- `packages/mcp-server/src/event-buffer.ts`
- `packages/mcp-server/src/event-bus.ts`
- `packages/mcp-server/src/event-dead-letter.ts`
- `packages/mcp-server/src/event-gate.ts`
- `packages/mcp-server/src/event-id.ts`
- `packages/mcp-server/src/event-outbox.ts`
- `packages/mcp-server/src/event-schema.ts`
- `packages/mcp-server/src/event-seq.ts`
- `packages/mcp-server/src/event-sources.ts`
- `packages/mcp-server/src/event-stream.ts`
