<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/48)","sourcesHash":"01d6d58c229a960849987869dce0dece1b2425772927bae3790b799c12a16b5b","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (14/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides event integrity, ordering, buffering, validation, announcement, and source-mapping support around the substrate event ledger.

## Interface

- `packages/mcp-server/src/event-attest.ts` exports `ATTEST_MAX_IDS` (50), `ATTESTATION_TYPE`, `Attestation`, `eventSignFromEnv`, `eventIntact`, `attestationBody`, and `parseIds` with `IdsParse`. No signing function is shown in this file; `attestationBody` always sets `signature: null`.
- `packages/mcp-server/src/event-buffer.ts` exports `EventBuffer`, `DeadLetterStore`, `BufferedEvent`, `DeadLetter`, `DeadLetterCause`, `DEAD_LETTER_CAUSES`, `EventDelivery`, `EnqueueOutcome`, `GapRecord`, `TransitionApplyResult`, buffer/dead-letter limits, and `EVENT_DRAIN_TICK_MS`. `EventBuffer` provides `enqueue`, `drain`, `drainSession`, `abandonAll`, `applyTransition`, `getGaps`, `lastSeqOf`, `tipOf`, `find`, `stats`, `size`, and `durable`.
- `packages/mcp-server/src/event-dead-letter.ts` separately exports another `DeadLetterStore`, plus `DEAD_LETTER_REASONS`, `DeadLetterReason`, `DeadLetterCandidate`, `StoredDeadLetter`, and `DeadLetterRecord`. Its store provides `record`, `records`, `depth`, and `durable`.
- `packages/mcp-server/src/event-bus.ts` exports `createEventBus`, `EventHint`, `EventBus`, `MeasuredEventBus`, `EventBusClient`, `EventBusDeps`, `EventBusStats`, `EVENT_BUS_CHANNEL`, `MAX_HINT_BYTES`, reconnect limits, and `PUBLISH_DEADLINE_MS`.
- `packages/mcp-server/src/event-stream.ts` exports `eventStreamFromEnv`, `StreamEntry`, `StreamBackend`, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `StreamBackendError`, `dragonflyStreamBackend`, stream limits, and `STREAM_COMMANDS`. Only the `StreamStats` interface is shown at the end of the supplied portion.
- `packages/mcp-server/src/event-gate.ts` exports `parseEventGateMode`, `gateScanText`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, `defectPayload`, `EVENT_GATE_ACTION`, and `GATE_SCAN_MAX_CHARS`.
- `packages/mcp-server/src/event-schema.ts` exports `PAYLOAD_SCHEMAS`, `PayloadSchemaEntry`, `parseEventSchemaMode`, `schemaDigest`, `checkPayload`, `unregisteredPair`, `schemaRefuses`, `schemaRefusalText`, `schemaDefectPayload`, and `describeSchemas`.
- `packages/mcp-server/src/event-id.ts` exports `eventIdDeterministicFromEnv`; `packages/mcp-server/src/event-seq.ts` exports `EVENT_SEQ_KEY`, `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, and `seqReport`; `packages/mcp-server/src/event-outbox.ts` exports `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `announcement`, `planSweep`, and `newStats`.
- `packages/mcp-server/src/event-sources.ts` exports `SurfaceRule`, `EventSource`, `SilentSource`, `EVENT_SOURCES`, and `SILENT_SOURCES`, where each non-silent source supplies a deterministic `sample()`.

## Contracts

- `parseIds` accepts only arrays of 1–50 strings matching `evt_` followed by 32 lowercase hex characters, then deduplicates them. `eventIntact` recomputes `eventHash` over the event without its `hash` field and compares it with the stored hash.
- Environment switches are exact after trimming and lowercasing: attestation and sequence numbering require `on`; deterministic ids require `deterministic`; gate and schema modes accept only `shadow` or `enforce`, otherwise `off`. Outbox sweep values are defaulted, disabled by `0`, or clamped to 30–86400 seconds; stream length is clamped to 100–1,000,000.
- In `packages/mcp-server/src/event-buffer.ts`, buffer and attempt limits are forced to at least 1. `enqueue` dead-letters as `overflow` at capacity or `exhausted` when the attempt ceiling is already reached. Reasons are truncated to 300 characters. `drain` preserves per-session order, stops the pass on `held`, immediately dead-letters `refused` outcomes, increments attempts for transient failures, and dead-letters later events in the same session as `chain-blocked` after exhaustion or refusal.
- `applyTransition` throws `TypeError` for an idempotency key failing `IDEMPOTENCY_KEY_PATTERN`. A previously applied key returns the first result without invoking `apply` again. Only `lastSeq + 1` applies immediately; later sequences are flagged as gaps and buffered only while capacity remains, while sequences at or below the frontier are flagged as replayed. Gap `missing` lists are capped at 100 and each graph’s flag log at 1,000.
- The buffer’s `DeadLetterStore` is bounded and evicts the oldest record, writing the evicted id, hash, and cause to stderr. The store in `packages/mcp-server/src/event-dead-letter.ts` has different reason values, generates `dlq_` ids, appends JSONL when a path is configured, holds records in memory after a failed flush, skips malformed stored lines, and reports `durable` only when no held records remain.
- `packages/mcp-server/src/event-bus.ts` builds publish messages from six named fields, drops messages over 1,024 UTF-8 bytes, bounds publish waiting by deadline, returns `false` rather than throwing for publish failure paths shown, validates incoming hints with a stripping zod schema, ignores oversize or malformed messages, isolates listener exceptions, and uses generation checks plus doubling reconnect delays from 1,000 to 30,000 ms.
- `packages/mcp-server/src/event-gate.ts` scans selected text fields and stringified payload, truncated to 262,144 characters. A scanner exception produces `failed: true`; under `enforce`, failure or any rule refuses. Defect payload fields are limited to nonempty strings of at most 128 characters or `null`.
- `packages/mcp-server/src/event-schema.ts` passes unregistered, non-object-payload, and non-string-action inputs without judgement. Registered mismatches report at most 10 `path: code` issues. Only `enforce` plus a registered failure refuses.
- `packages/mcp-server/src/event-seq.ts` overwrites the reserved sequence key, wraps non-object payloads under `_payload`, accepts only nonnegative integer sequence values in `seqOf`, and treats an unnumbered event as ending a numbering run in `seqReport`.
- `packages/mcp-server/src/event-stream.ts` accepts positions only as digits, a dash, and digits; counts must be integers from 1 to 100. `parseRange` skips entries missing `id`, `kind`, or `ts` or having an invalid position. A failed stream command closes the current client so the next call opens another.

## Connections

- `packages/mcp-server/src/event-attest.ts` depends on `eventHash` from `packages/mcp-server/src/event.ts` and `SubstrateEvent` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/event-buffer.ts` depends on `IDEMPOTENCY_KEY_PATTERN`, `OutboxFile`, and `outboxBackoffMs`. `packages/mcp-server/src/event-dead-letter.ts` depends on Node filesystem/crypto modules, `zod`, `parseStoredLine`, and `StoredEvent`.
- `packages/mcp-server/src/event-bus.ts` depends on `zod` and redaction helpers. `packages/mcp-server/src/event-stream.ts` depends on Bun’s `RedisClient`, `COMMAND_TIMEOUT_MS`, `sharedDeadline`, and redaction helpers.
- `packages/mcp-server/src/event-gate.ts` uses `findingRules` from `packages/mcp-server/src/docs-ingest.ts` as its default scanner. `packages/mcp-server/src/event-schema.ts` uses Node crypto and `zod`. `packages/mcp-server/src/event-sources.ts` imports only types from `packages/mcp-server/src/types.ts` in the shown code.

## Review notes

- Check changes to the two distinct `DeadLetterStore` classes and their incompatible cause/reason vocabularies, persistence behaviour, bounds, and replay expectations.
- Check chain-order changes against `tails`, `drainSession`, blocked-session handling, exhaustion, refusal, and `chain-blocked` propagation.
- Check that changes to caps do not silently discard gap flags, pending transitions, parked events, or dead-letter records beyond the behaviour explicitly coded.
- Check environment parsing, digest inputs, registered schema examples, sequence-key handling, and event-id validation after any change to those pure helpers.
- Check bus and stream changes for byte limits, deadline handling, stale-generation callbacks, reconnect state, position exclusivity, and redaction of connection errors.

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
