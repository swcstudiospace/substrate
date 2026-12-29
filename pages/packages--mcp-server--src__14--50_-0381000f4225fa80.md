<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/50)","sourcesHash":"2d01454811e56705df84ac645bd9bc2507471d59f7c73362fa94e054945e0edd","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/event-ack.ts","packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (14/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements optional reliability, ordering, validation, and distribution mechanisms for substrate ledger events.

## Interface

- `packages/mcp-server/src/event-ack.ts` exports `EVENT_ACK_ACTION`, `ACK_OUTCOMES`, `ACK_REASON_MAX`, `ACK_READ_LIMIT`, `eventAckFromEnv`, `ackSession`, `parseAck`, `foldAcks`, `countByOutcome`, and `isRepeat`.
- `packages/mcp-server/src/event-attest.ts` exports `ATTEST_MAX_IDS`, `ATTESTATION_TYPE`, `eventSignFromEnv`, `eventIntact`, `attestationBody`, and `parseIds`.
- `packages/mcp-server/src/event-buffer.ts` exports `sealOnto`, `DEAD_LETTER_CAUSES`, `DeadLetterStore`, `EventBuffer`, and buffer, attempt, dead-letter, and drain constants.
- `packages/mcp-server/src/event-bus.ts` exports `EventHint`, `EventBusClient`, `EventBus`, `MeasureEventBus`, `createEventBus`, channel, size, reconnect, and publish-deadline constants.
- `packages/mcp-server/src/event-dead-letter.ts` exports a separate `DeadLetterStore`, `DEAD_LETTER_REASONS`, `DeadLetterCandidate`, `DeadLetterRecord`, and `StoredDeadLetter`.
- `packages/mcp-server/src/event-gate.ts` exports `parseEventGateMode`, `gateScanText`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, and `defectPayload`.
- `packages/mcp-server/src/event-id.ts` exports `eventIdDeterministicFromEnv`.
- `packages/mcp-server/src/event-outbox.ts` exports `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `announcement`, `planSweep`, and `newStats`.
- `packages/mcp-server/src/event-schema.ts` exports `PAYLOAD_SCHEMAS`, `schemaDigest`, `checkPayload`, `unregisteredPair`, `schemaRefuses`, `schemaRefusalText`, `schemaDefectPayload`, and `describeSchemas`.
- `packages/mcp-server/src/event-seq.ts` exports `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, and `seqReport`.
- `packages/mcp-server/src/event-sources.ts` exports `SurfaceRule`, `EventSource`, `SilentSource`, `EVENT_SOURCES`, and `SILENT_SOURCES`.
- `packages/mcp-server/src/event-stream.ts` exports `eventStreamFromEnv`, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `StreamBackendError`, `dragonflyStreamBackend`, and stream limits.

No external callers are shown in the supplied source.

## Contracts

- `parseAck` requires an `evt_` identifier followed by 32 hexadecimal characters, an outcome in `ACK_OUTCOMES`, and a consumer matching its lowercase pattern. `declined` and `failed` require a non-empty reason. Accepted reasons are redacted and truncated to 240 characters; omitted consumers become `default`.
- `foldAcks` skips malformed rows and retains the latest acknowledgement for each key derived from the row; input rows are expected in chain order. `isRepeat` compares only outcome and reason against the latest acknowledgement.
- `parseIds` accepts 1–50 valid event identifiers and deduplicates them. `eventIntact` recomputes the event hash after removing the stored `hash` field and compares the result.
- `EventBuffer.enqueue` dead-letters events when capacity or the attempt ceiling is reached. Delivery preserves per-session ordering, blocks later events after a failure, treats `held` as spending no attempt, immediately dead-letters deterministic refusals, and dead-letters later events in a session whose predecessor exhausts or is refused.
- `applyTransition` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, returns the first result for a duplicate key, applies only `lastSeq + 1`, buffers later sequences subject to capacity, records gaps, and flags lower sequences as replayed. A throwing `apply` records no applied key.
- The bounded `DeadLetterStore` in `packages/mcp-server/src/event-buffer.ts` evicts the oldest record above capacity, writes the evicted identifier and hash to stderr, and counts evictions. The separate store in `packages/mcp-server/src/event-dead-letter.ts` appends JSONL when configured, retains records in memory after filesystem failures, and reports malformed stored lines.
- `createEventBus` returns `null` when disabled or given a blank URL. Publishing constructs only the six `EventHint` fields, drops messages over 1,024 UTF-8 bytes, applies a 2,000 ms deadline, and returns `false` rather than throwing after failures. Received oversize, malformed, or schema-invalid messages are ignored.
- `gateRefuses` returns true only in `enforce` mode when rules fire or scanning throws. `schemaRefuses` returns true only in `enforce` mode for a registered pair whose payload fails; unregistered or unreadable payloads pass `checkPayload`.
- `withSeq` overwrites the sequence key, wrapping non-object payloads under `_payload`. `seqReport` starts runs at sequence 0, expects increments of one, ends a run at an unnumbered event, and records other numbered events as gaps.

## Connections

- `packages/mcp-server/src/event-ack.ts` depends on `envFlag` and `redact`.
- `packages/mcp-server/src/event-attest.ts` depends on `envFlag`, `eventHash`, and `SubstrateEvent`.
- `packages/mcp-server/src/event-buffer.ts` depends on `eventHash`, `IDEMPOTENCY_KEY_PATTERN`, `withSeq`, `OutboxFile`, and `outboxBackoffMs`.
- `packages/mcp-server/src/event-bus.ts` depends on `zod`, `REDACTED`, and `redact`.
- `packages/mcp-server/src/event-dead-letter.ts` depends on Node filesystem and cryptography APIs, `zod`, `parseStoredLine`, `StoredEvent`, and `SubstrateEvent`.
- `packages/mcp-server/src/event-gate.ts` depends on `findingRules` from `docs-ingest.ts`.
- `packages/mcp-server/src/event-schema.ts` depends on Node cryptography, `zod`, event types, and its embedded payload registry.
- `packages/mcp-server/src/event-stream.ts` depends on Bun's `RedisClient`, cache timeout configuration, deadline and redaction helpers, and `envFlag`.
- `packages/mcp-server/src/event-sources.ts` imports only event types from `types.ts`.

## Review notes

- Distinguish the two exported `DeadLetterStore` classes and their incompatible record shapes, causes, bounds, and persistence behaviour.
- Check changes to identifier, consumer, position, and idempotency patterns against every parser and stored-record validator.
- Verify buffer changes against chain ordering, `unchained` propagation, backoff, attempt accounting, rechain sequence assignment, and session-wide dead-lettering.
- Check gate and schema changes for mode handling, registered-pair selection, issue truncation, and exclusion of payload values from refusal or defect data.
- Verify event-bus and event-stream changes for byte limits, deadline handling, stale-client replacement, reconnect generation checks, and redaction of connection errors.
- Check additions to `EVENT_SOURCES` or `PAYLOAD_SCHEMAS` for corresponding kind, surface, action, version, example, and digest changes.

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
