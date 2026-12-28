<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/49)","sourcesHash":"01d6d58c229a960849987869dce0dece1b2425772927bae3790b799c12a16b5b","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (14/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides integrity, ordering, buffering, validation, and distribution helpers for stored substrate events.

## Interface

- `packages/mcp-server/src/event-attest.ts` exports `ATTEST_MAX_IDS`, `ATTESTATION_TYPE`, `eventSignFromEnv`, `Attestation`, `eventIntact`, `attestationBody`, `IdsParse`, and `parseIds` for building attestations and validating requested event IDs.
- `packages/mcp-server/src/event-buffer.ts` exports `EventBuffer`, `DeadLetterStore`, `BufferedEvent`, `DeadLetter`, `EventDelivery`, `EnqueueOutcome`, `GapRecord`, `TransitionApplyResult`, buffer limits, and `DEAD_LETTER_CAUSES` for retrying ledger writes and ordering transitions.
- `packages/mcp-server/src/event-bus.ts` exports `createEventBus`, `EventBus`, `MeasureEventBus`, `EventBusClient`, `EventHint`, `EventBusStats`, channel and reconnect/publish limits.
- `packages/mcp-server/src/event-dead-letter.ts` exports a separate `DeadLetterStore`, `DeadLetterRecord`, `StoredDeadLetter`, `DEAD_LETTER_REASONS`, and `DeadLetterCandidate`.
- `packages/mcp-server/src/event-gate.ts` exports `parseEventGateMode`, `gateScanText`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, and `defectPayload`.
- `packages/mcp-server/src/event-id.ts` exports `eventIdDeterministicFromEnv`; `packages/mcp-server/src/event-seq.ts` exports `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, and `seqReport`.
- `packages/mcp-server/src/event-outbox.ts` exports `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `announcement`, `planSweep`, and `newStats`.
- `packages/mcp-server/src/event-schema.ts` exports `PAYLOAD_SCHEMAS`, `parseEventSchemaMode`, `checkPayload`, `schemaDigest`, `schemaRefuses`, `schemaDefectPayload`, `unregisteredPair`, and `describeSchemas`.
- `packages/mcp-server/src/event-sources.ts` exports `EVENT_SOURCES`, `SILENT_SOURCES`, `EventSource`, `SilentSource`, and `SurfaceRule`; `packages/mcp-server/src/event-stream.ts` exports `eventStreamFromEnv`, `parsePosition`, `parseCount`, `parseRange`, `positionBefore`, `StreamBackendError`, and `dragonflyStreamBackend`.

## Contracts

- `parseIds` requires 1–50 IDs matching `evt_` plus 32 lowercase hex characters and deduplicates them. `eventIntact` recomputes `eventHash` over the event without its stored `hash`; `attestationBody` copies identity, chain, surface, session, kind, and timestamp fields with `signature: null`.
- `EventBuffer.enqueue` dead-letters on capacity overflow or exhausted attempts. `drain` preserves per-session order, blocks a session after a non-due or transiently failed entry, spends no attempt on `held`, immediately dead-letters `refused`, and dead-letters later same-session entries as `chain-blocked` after exhaustion. `applyTransition` rejects malformed idempotency keys, returns the first result for duplicates, buffers future sequences with a gap record, records past sequences as replayed, and records nothing if `apply` throws.
- `DeadLetterStore` in `event-buffer.ts` is bounded and evicts the oldest record; the store in `event-dead-letter.ts` appends JSONL when a path is configured, otherwise holds records in memory, and never throws from `record`.
- `createEventBus` returns null unless enabled with a nonblank URL. `publish` constructs only the six hint fields, drops oversized messages, applies a publish deadline, and returns `false` instead of throwing on failure.
- The event gate and schema checks refuse only in `enforce` mode; the gate also refuses when scanning fails in that mode. `checkPayload` passes unregistered pairs and non-object payloads.
- `seqReport` starts runs at sequence 0, expects increments of one, ends runs at unnumbered events, and reports nonconforming numbered events as gaps. Stream positions must match the stream-ID pattern, and counts must be integers from 1 to `STREAM_READ_MAX`.

## Connections

- Attestation and sequencing depend on `eventHash` and types from `packages/mcp-server/src/event.ts` and `packages/mcp-server/src/types.ts`; buffering also uses `IDEMPOTENCY_KEY_PATTERN`, `OutboxFile`, and `outboxBackoffMs`.
- The bus and stream use `redact` from `packages/mcp-server/src/redact.ts`; the stream additionally uses Bun's `RedisClient`, `COMMAND_TIMEOUT_MS`, and `sharedDeadline`.
- The gate uses `findingRules` from `packages/mcp-server/src/docs-ingest.ts`. Schema and bus parsing use `zod`; the standalone dead-letter store uses Node filesystem and crypto APIs and `parseStoredLine`/`StoredEvent` from `event.ts`.

## Review notes

- Check any change to hash inputs, ID formats, sequence handling, or `prev` handling against chain integrity and existing stored events.
- Verify buffer changes preserve per-session ordering, attempt accounting, persistence rewrites, and the distinction between the two differently shaped `DeadLetterStore` implementations and their cause/reason sets.
- Check gate, schema, bus, and stream changes for values leaking into logs, defect payloads, hints, or stream entries; the shown code limits those outputs to names, paths, codes, IDs, kinds, and timestamps.
- Review limit changes together: attestation IDs, buffer and dead-letter capacities, gap truncation, hint bytes, stream length, scan length, and schema issue counts all affect visibility or loss behaviour.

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
