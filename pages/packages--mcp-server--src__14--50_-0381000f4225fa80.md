<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/50)","sourcesHash":"a6ec05d40bfd70a8f2e850c51995496e607d334b75cb6164d3596f9e2af3f249","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/event-ack.ts","packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (14/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements validation, delivery, ordering, and notification helpers for substrate ledger events in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/event-ack.ts`: exports `EVENT_ACK_ACTION`, `ACK_OUTCOMES`, `ACK_REASON_MAX`, `ACK_READ_LIMIT`, `eventAckFromEnv`, `ackSession`, `parseAck`, `foldAcks`, `countByOutcome`, `isRepeat`, and types `AckOutcome`, `AckInput`, `AckParse`, `AckRow`, `Ack`.
- `packages/mcp-server/src/event-attest.ts`: exports `ATTEST_MAX_IDS`, `ATTESTATION_TYPE`, `eventSignFromEnv`, `eventIntact`, `attestationBody`, `parseIds`, and types `Attestation`, `IdsParse`.
- `packages/mcp-server/src/event-buffer.ts`: exports `DEFAULT_EVENT_BUFFER_MAX`, `DEFAULT_EVENT_BUFFER_MAX_ATTEMPTS`, `DEFAULT_DEAD_LETTER_MAX`, `EVENT_DRAIN_TICK_MS`, `DEAD_LETTER_CAUSES`, `DeadLetterStore`, `EventBuffer`, and types including `BufferedEvent`, `DeadLetter`, `DeadLetterCause`, `EventDelivery`, `EnqueueOutcome`, `GapRecord`, `TransitionApplyResult`.
- `packages/mcp-server/src/event-dead-letter.ts`: exports a second, distinct `DeadLetterStore`, `DEAD_LETTER_REASONS`, `StoredDeadLetter`, and types `DeadLetterReason`, `DeadLetterCandidate`, `DeadLetterRecord`, `DeadLetterOptions`.
- `packages/mcp-server/src/event-bus.ts`: exports `EVENT_BUS_CHANNEL`, `MAX_HINT_BYTES`, `RECONNECT_MIN_MS`, `RECONNECT_MAX_MS`, `PUBLISH_DEADLINE_MS`, `createEventBus`, and types `EventHint`, `EventBusClient`, `EventBus`, `EventBusStats`, `MeasureEventBus`, `EventBusDeps`.
- `packages/mcp-server/src/event-gate.ts`: exports `EVENT_GATE_ACTION`, `GATE_SCAN_MAX_CHARS`, `parseEventGateMode`, `gateScanText`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, `defectPayload`, and types `EventGateMode`, `GateVerdict`.
- `packages/mcp-server/src/event-id.ts`: exports `eventIdDeterministicFromEnv`.
- `packages/mcp-server/src/event-outbox.ts`: exports `EVENT_SUBJECT_PREFIX`, `EVENT_OUTBOX_SWEEP_DEFAULT_S`, `EVENT_OUTBOX_LOOKBACK_MS`, `SWEEP_BATCH`, `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `announcement`, `planSweep`, `newStats`, and related types.
- `packages/mcp-server/src/event-schema.ts`: exports `EVENT_SCHEMA_ACTION`, `EVENT_SCHEMA_UNREGISTERED_ACTION`, `EVENT_SCHEMA_MAX_ISSUES`, `PAYLOAD_SCHEMAS`, `parseEventSchemaMode`, `schemaDigest`, `checkPayload`, `unregisteredPair`, `schemaRefuses`, `schemaRefusalText`, `schemaDefectPayload`, `describeSchemas`, and related types.
- `packages/mcp-server/src/event-seq.ts`: exports `EVENT_SEQ_KEY`, `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, `seqReport`, and types `SeqGap`, `SeqReport`.
- `packages/mcp-server/src/event-sources.ts`: exports `EVENT_SOURCES`, `SILENT_SOURCES`, and types `SurfaceRule`, `EventSource`, `SilentSource`; each `EventSource` provides `sample()`. No other caller is shown in the given sources.
- `packages/mcp-server/src/event-stream.ts`: exports `EVENT_STREAM_KEY`, `STREAM_COMMANDS`, stream length/read limits, `eventStreamFromEnv`, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `StreamBackendError`, `dragonflyStreamBackend`, and related types.

## Contracts

- `parseAck` in `packages/mcp-server/src/event-ack.ts` requires `evt_` plus 32 hex chars, an outcome in `ACK_OUTCOMES`, a non-empty reason for `declined`/`failed`, and a consumer matching its pattern or defaulting to `default`; it truncates the redacted reason to `ACK_REASON_MAX`. `foldAcks` skips rows whose payload action, outcome, or consumer do not match, and keeps the last row per surface/consumer key.
- `parseIds` in `packages/mcp-server/src/event-attest.ts` requires 1 to `ATTEST_MAX_IDS` ids of the same event-id form and deduplicates them. `eventIntact` compares `eventHash` of the event without `hash` against the stored `hash`.
- `EventBuffer.enqueue` in `packages/mcp-server/src/event-buffer.ts` dead-letters with cause `overflow` at `max` or `exhausted` when attempts reach `maxAttempts`; `runDrain` preserves per-session order, blocks a session after a non-due or transiently failed entry, dead-letters `refused` outcomes immediately, and dead-letters later entries of an exhausted session as `chain-blocked`. `applyTransition` throws `TypeError` for a key not matching `IDEMPOTENCY_KEY_PATTERN`, returns the first result for a duplicate key, applies only `last + 1`, and otherwise records a `gap` or `replayed_seq` flag bounded by its own log cap.
- Both dead-letter stores validate persisted entries on load and bound stored reason text; the `packages/mcp-server/src/event-buffer.ts` store evicts the oldest record over `max` and increments its eviction count, while `packages/mcp-server/src/event-dead-letter.ts` `record` never throws and holds records in memory when its append fails.
- `Bus.publish` in `packages/mcp-server/src/event-bus.ts` builds a message from six named fields, drops it over `MAX_HINT_BYTES`, races the client publish against `PUBLISH_DEADLINE_MS`, and returns `false` instead of throwing on failure or when stopped. `parseHint` rejects oversize, non-JSON, or schema-mismatched messages.
- `gateRefuses` in `packages/mcp-server/src/event-gate.ts` is true only in `enforce` mode when the scan failed or returned rules; `gateScan` catches scanner throws as `failed: true`. `checkPayload` in `packages/mcp-server/src/event-schema.ts` returns a passing verdict for unregistered `(kind, action)` pairs, and `schemaRefuses` is true only in `enforce` for a registered mismatch.
- `seqReport` in `packages/mcp-server/src/event-seq.ts` treats `0` as a run start, expects each later numbered event to be exactly one more, ends a run at an unnumbered event, and records other numbered events as gaps.

## Connections

- `packages/mcp-server/src/event-ack.ts` depends on `./env-flag.ts` and `./redact.ts`; `packages/mcp-server/src/event-attest.ts` and `packages/mcp-server/src/event-seq.ts` depend on `./env-flag.ts`, with attest also using `eventHash` from `./event.ts` and `SubstrateEvent` from `./types.ts`.
- `packages/mcp-server/src/event-buffer.ts` depends on `IDEMPOTENCY_KEY_PATTERN` from `./event.ts`, `OutboxFile` and `outboxBackoffMs` from `./outbox-file.ts`, and `SubstrateEvent` from `./types.ts`; `packages/mcp-server/src/event-dead-letter.ts` depends on node `crypto`, `fs`, `path`, `zod`, and `parseStoredLine`/`StoredEvent` from `./event.ts`.
- `packages/mcp-server/src/event-bus.ts` depends on `zod` and `./redact.ts`; `packages/mcp-server/src/event-stream.ts` depends on `RedisClient` from `bun`, `COMMAND_TIMEOUT_MS` from `./cache.ts`, `sharedDeadline` from `./deadline.ts`, `./env-flag.ts`, and `./redact.ts`.
- `packages/mcp-server/src/event-gate.ts` depends on `findingRules` from `docs-ingest.ts`; `packages/mcp-server/src/event-schema.ts` depends on node `crypto`, `zod`, and `./types.ts`; `packages/mcp-server/src/event-sources.ts` imports only types from `./types.ts`.

## Review notes

- Check any change to id, consumer, position, or idempotency-key patterns in `packages/mcp-server/src/event-ack.ts`, `packages/mcp-server/src/event-attest.ts`, `packages/mcp-server/src/event-stream.ts`, and `packages/mcp-server/src/event-buffer.ts` against all producers and stored data, since mismatches silently reject or dead-letter.
- Check limit changes (`ACK_REASON_MAX`, `ATTEST_MAX_IDS`, buffer/dead-letter maxima, `MAX_HINT_BYTES`, `GATE_SCAN_MAX_CHARS`, `EVENT_SCHEMA_MAX_ISSUES`, stream length bounds) for truncation, eviction, and dropped-hint behaviour.
- For `packages/mcp-server/src/event-schema.ts`, verify a schema or `rules` change also changes `schemaDigest` output and updates the entry `version` and `example`.
- For the two `DeadLetterStore` classes, confirm which store a change touches; they have different record shapes, causes, and persistence behaviour.
- For `packages/mcp-server/src/event-buffer.ts`, test duplicate, in-order, gapped, and replayed `applyTransition` deliveries and per-session drain blocking together, since they share `lastSeq`, `appliedKeys`, and pending-transition state.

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
