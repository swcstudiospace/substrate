<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/49)","sourcesHash":"a6ec05d40bfd70a8f2e850c51995496e607d334b75cb6164d3596f9e2af3f249","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/event-ack.ts","packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (14/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the pure validation, ordering, durability, and notification helpers for stored ledger events in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/event-ack.ts`: `EVENT_ACK_ACTION`, `ACK_OUTCOMES`, `ACK_REASON_MAX`, `ACK_READ_LIMIT`, `eventAckFromEnv`, `ackSession`, `parseAck`, `foldAcks`, `countByOutcome`, and `isRepeat` for validating and aggregating acknowledgements.
- `packages/mcp-server/src/event-attest.ts`: `ATTEST_MAX_IDS`, `ATTESTATION_TYPE`, `eventSignFromEnv`, `eventIntact`, `attestationBody`, and `parseIds` for building attestations and validating event-id lists.
- `packages/mcp-server/src/event-buffer.ts`: `EventBuffer` and `DeadLetterStore`, with `enqueue`, `drain`, `drainSession`, `abandonAll`, `applyTransition`, `getGaps`, `tipOf`, and `stats`.
- `packages/mcp-server/src/event-bus.ts`: `createEventBus` returns a `MeasuredEventBus` or `null`; it exposes `publish`, `subscribe`, `stop`, and `stats`, plus channel, size-limit, reconnect, and publish-deadline constants.
- `packages/mcp-server/src/event-dead-letter.ts`: a second `DeadLetterStore`, `DEAD_LETTER_REASONS`, `StoredDeadLetter`, and `record`, `records`, `depth`, and `durable`.
- `packages/mcp-server/src/event-gate.ts`: `parseEventGateMode`, `gateScanText`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, and `defectPayload`.
- `packages/mcp-server/src/event-id.ts`: `eventIdDeterministicFromEnv`.
- `packages/mcp-server/src/event-outbox.ts`: `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `announcement`, `planSweep`, and `newStats`.
- `packages/mcp-server/src/event-schema.ts`: `PAYLOAD_SCHEMAS`, `parseEventSchemaMode`, `schemaDigest`, `checkPayload`, `unregisteredPair`, `schemaRefuses`, `schemaDefectPayload`, and `describeSchemas`.
- `packages/mcp-server/src/event-seq.ts`: `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, and `seqReport`.
- `packages/mcp-server/src/event-sources.ts`: `EVENT_SOURCES`, `SILENT_SOURCES`, `EventSource`, `SilentSource`, and `SurfaceRule`; each source supplies a `sample()` event.
- `packages/mcp-server/src/event-stream.ts`: `eventStreamFromEnv`, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `dragonflyStreamBackend`, and `StreamBackendError`.

## Contracts

`parseAck` requires an `evt_` identifier with 32 lowercase hexadecimal characters, an outcome in `ACK_OUTCOMES`, a non-empty reason for `declined` or `failed`, and a consumer matching its lowercase pattern, defaulting to `default`; accepted reasons are passed through `redact` and truncated to 240 characters. `foldAcks` skips malformed rows and replaces an earlier acknowledgement when a later row for the same map key arrives. `parseIds` accepts 1–50 valid event ids and deduplicates them. `eventIntact` compares the stored hash with `eventHash` over the event without its `hash` field.

`EventBuffer.enqueue` dead-letters on overflow or exhausted attempts, while `drain` stops a session after a non-due, transient, exhausted, or refused entry and stops entirely on `held`; refused or exhausted entries also dead-letter later entries from the same session as `chain-blocked`. `applyTransition` throws for an invalid idempotency key, returns the first result for a duplicate key without re-running the effect, buffers future sequences subject to the buffer maximum, records gaps capped at 100 missing sequence numbers and 1,000 gap records per graph, and flags sequences at or below the frontier as replayed. `DeadLetterStore` in this file evicts the oldest record above its maximum and writes that eviction to stderr.

The separate store in `packages/mcp-server/src/event-dead-letter.ts` has no record cap in the shown code; it appends JSONL when a path is configured, holds records in memory after a failed append, and reports `durable` only when a path exists and no records are held.

`createEventBus` returns `null` when disabled or given a blank URL. `publish` returns `false` when stopped, oversize, or failed, enforces a 1,024-byte hint limit and a 2,000 ms publish deadline, and reconnects subscriptions with backoff from 1,000 ms to 30,000 ms. `gateScan` returns `failed: true` when the scanner throws, and `gateRefuses` requires `enforce` mode plus a finding or failure. `checkPayload` passes unregistered `(kind, action)` pairs unchanged and reports at most ten `path: code` issues for registered mismatches. `seqReport` starts runs at sequence `0`, requires increments of one within a run, and records other numbered events as gaps.

## Connections

These files depend on `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/outbox-file.ts`, `packages/mcp-server/src/docs-ingest.ts`, `packages/mcp-server/src/cache.ts`, and `packages/mcp-server/src/deadline.ts`, plus `zod`, Node filesystem and crypto APIs, and Bun's `RedisClient` in the stream backend.

## Review notes

Check the two different `DeadLetterStore` implementations and reason vocabularies before changing either. Check every new bound, truncation, redaction, or stderr disclosure against neighbouring event code. Preserve chain ordering in buffer drains, per-graph sequence and idempotency behaviour, and the distinction between malformed rows being skipped and invalid caller input being rejected. Verify environment parsing for each feature separately, since the shown switches use `envFlag`, exact string matching, mode parsing, and numeric clamping in different files.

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

- `packages/mcp-server/src/event-ack.ts`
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
