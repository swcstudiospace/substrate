<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/50)","sourcesHash":"a6ec05d40bfd70a8f2e850c51995496e607d334b75cb6164d3596f9e2af3f249","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/event-ack.ts","packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (14/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements validation, ordering, buffering, delivery, announcement, and integrity helpers for substrate ledger events.

Interface

- `packages/mcp-server/src/event-ack.ts`: exports `EVENT_ACK_ACTION`, `ACK_OUTCOMES`, `AckOutcome`, `ACK_REASON_MAX`, `ACK_READ_LIMIT`, `eventAckFromEnv`, `ackSession`, `AckInput`, `AckParse`, `parseAck`, `AckRow`, `Ack`, `foldAcks`, `countByOutcome`, and `isRepeat`.
- `packages/mcp-server/src/event-attest.ts`: exports `ATTEST_MAX_IDS`, `ATTESTATION_TYPE`, `eventSignFromEnv`, `Attestation`, `eventIntact`, `attestationBody`, `IdsParse`, and `parseIds`.
- `packages/mcp-server/src/event-buffer.ts`: exports buffer/dead-letter defaults, `BufferedEvent`, `DeadLetterCause`, `DeadLetter`, `EventDelivery`, `EnqueueOutcome`, `DeadLetterStore`, `GapKind`, `GapRecord`, `TransitionApplyResult`, `EventBufferOptions`, `EventBufferStats`, and `EventBuffer` with `enqueue`, `drain`, `drainSession`, `abandonAll`, `applyTransition`, `getGaps`, and `lastSeqOf`.
- `packages/mcp-server/src/event-dead-letter.ts`: separately exports `DEAD_LETTER_REASONS`, `DeadLetterReason`, `DeadLetterCandidate`, `StoredDeadLetter`, `DeadLetterRecord`, `DeadLetterOptions`, and another `DeadLetterStore` with `record`, `records`, `depth`, and `durable`.
- `packages/mcp-server/src/event-bus.ts`: exports channel/limit constants, `EventHint`, `EventBusClient`, `EventBus`, `EventBusStats`, `MeasuredEventBus`, `EventBusDeps`, and `createEventBus`.
- `packages/mcp-server/src/event-gate.ts`: exports `EVENT_GATE_ACTION`, `EventGateMode`, `parseEventGateMode`, `GATE_SCAN_MAX_CHARS`, `gateScanText`, `GateVerdict`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, and `defectPayload`.
- `packages/mcp-server/src/event-id.ts`: exports `eventIdDeterministicFromEnv`.
- `packages/mcp-server/src/event-outbox.ts`: exports subject/sweep constants, `EventOutboxSettings`, `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `Announcement`, `announcement`, `SweepPlan`, `planSweep`, `AnnounceStats`, and `newStats`.
- `packages/mcp-server/src/event-schema.ts`: exports schema actions, `EVENT_SCHEMA_MAX_ISSUES`, `EventSchemaMode`, `parseEventSchemaMode`, `PayloadSchemaEntry`, `PAYLOAD_SCHEMAS`, `schemaDigest`, `SchemaVerdict`, `checkPayload`, `UnregisteredPair`, `unregisteredPair`, `schemaRefuses`, `schemaRefusalText`, `schemaDefectPayload`, and `describeSchemas`.
- `packages/mcp-server/src/event-seq.ts`: exports `EVENT_SEQ_KEY`, `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, `SeqGap`, `SeqReport`, and `seqReport`.
- `packages/mcp-server/src/event-sources.ts`: exports `SurfaceRule`, `EventSource`, `SilentSource`, `EVENT_SOURCES`, and `SILENT_SOURCES`; each source supplies `sample()`.
- `packages/mcp-server/src/event-stream.ts`: exports stream constants, `EventStreamSettings`, `eventStreamFromEnv`, `StreamEntry`, `StreamBackend`, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `StreamRedisClient`, `MakeStreamClient`, `StreamBackendError`, `dragonflyStreamBackend`, and `StreamStats`. No call sites outside these files are shown in the supplied source.

Contracts

- `parseAck` requires `evt_` plus 32 lowercase hex characters, an outcome in `ACK_OUTCOMES`, a non-empty reason for `declined`/`failed`, and a consumer matching the lowercase pattern; it truncates the reason to 240 characters. `foldAcks` skips malformed rows and replaces earlier entries per grouping key; the supplied key expression is redacted.
- `parseIds` requires 1–50 valid event ids and deduplicates them. `eventIntact` recomputes `eventHash` over the event without `hash` and compares it to the stored hash. `attestationBody` copies identity, hash, surface, session, kind, timestamp, and `prev`, with `signature: null`.
- `EventBuffer.enqueue` dead-letters on overflow or exhausted attempts; `drain` preserves per-session order, stops spending attempts on `held`, immediately dead-letters `refused`, and increments attempts on transient failures. Exhaustion also dead-letters later parked events for the same session as `chain-blocked`. `applyTransition` rejects keys not matching `IDEMPOTENCY_KEY_PATTERN`, returns the first result for duplicates, buffers future sequences, and records gaps/replays.
- The `event-dead-letter.ts` store appends JSONL when a path is configured, otherwise holds records in memory; `record` generates `dlq_` ids and `flush` failures leave records held.
- `Bus.publish` drops hints over 1024 UTF-8 bytes and returns `false` on failure or after `stop`; `parseHint` returns `null` for oversize, invalid JSON, or schema mismatch. Reconnect delay doubles from 1000 ms to 30000 ms.
- `gateRefuses` is true only in `enforce` mode when rules fire or the scanner throws. `schemaRefuses` is true only in `enforce` mode for a registered pair with a failed check; unregistered pairs return the passing verdict.
- `seqReport` treats sequence `0` as a run start, expects increments of one, ends a run at an unnumbered event, and records other mismatches as gaps.

Connections

- Shared local dependencies include `./env-flag.ts`, `./redact.ts`, `./event.ts`, `./types.ts`, `./outbox-file.ts`, `./docs-ingest.ts`, `./cache.ts`, and `./deadline.ts`.
- External/runtime dependencies shown are `zod`, Node `node:crypto`, `node:fs`, and `node:path`, and Bun's `RedisClient` in `packages/mcp-server/src/event-stream.ts`.
- `packages/mcp-server/src/event-buffer.ts` persists through `OutboxFile`; `packages/mcp-server/src/event-dead-letter.ts` writes its own JSONL file directly.

Review notes

- Check the duplicated `DeadLetterStore` name and differing record shapes in `packages/mcp-server/src/event-buffer.ts` and `packages/mcp-server/src/event-dead-letter.ts` before changing either import or persisted format.
- Recheck ordering assumptions in `foldAcks`, `EventBuffer.drain`, `drainSession`, and `pendingTransitions`, especially same-session ordering and gap/replay handling.
- Recheck all caps and regex changes, environment-mode parsing, redaction/truncation of reasons and errors, and `schemaDigest` inputs when schemas or rules change.
- Recheck `EVENT_SOURCES` samples against their declared `kind`, `surface`, `actions`, `carriesRepo`, and `periodic` fields; no external test or vocabulary file is shown here.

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
