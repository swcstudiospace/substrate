<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/49)","sourcesHash":"34c6463420bfff40d3169eba26c3d149f78c7ab2a09257665a7019efc9ea3149","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (14/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements event integrity checks, ingest gates, sequencing, buffering and dead-lettering, payload schemas, source mappings, and announcement/stream delivery helpers for substrate events.

## Interface

- `packages/mcp-server/src/event-attest.ts`: exports `ATTEST_MAX_IDS` (50), `ATTESTATION_TYPE`, `eventSignFromEnv`, `Attestation`, `eventIntact`, `attestationBody`, `IdsParse`, and `parseIds`.
- `packages/mcp-server/src/event-id.ts`: exports `eventIdDeterministicFromEnv`.
- `packages/mcp-server/src/event-seq.ts`: exports `EVENT_SEQ_KEY`, `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, `SeqGap`, `SeqReport`, and `seqReport`.
- `packages/mcp-server/src/event-gate.ts`: exports `EVENT_GATE_ACTION`, `EventGateMode`, `parseEventGateMode`, `GATE_SCAN_MAX_CHARS`, `gateScanText`, `GateVerdict`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, and `defectPayload`.
- `packages/mcp-server/src/event-schema.ts`: exports mode parsing, `PAYLOAD_SCHEMAS`, `schemaDigest`, `checkPayload`, `unregisteredPair`, `schemaRefuses`, `schemaRefusalText`, `schemaDefectPayload`, and `describeSchemas`.
- `packages/mcp-server/src/event-outbox.ts`: exports `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `announcement`, `planSweep`, and `newStats`, plus subject, sweep, and batch constants.
- `packages/mcp-server/src/event-buffer.ts`: exports buffer/dead-letter constants, `BufferedEvent`, `DeadLetter`, `DeadLetterCause`, `EventDelivery`, `EnqueueOutcome`, `DeadLetterStore`, transition-ordering types, `EventBuffer`, and `EventBufferStats`.
- `packages/mcp-server/src/event-dead-letter.ts`: separately exports `DEAD_LETTER_REASONS`, `DeadLetterReason`, `DeadLetterCandidate`, `StoredDeadLetter`, `DeadLetterRecord`, `DeadLetterOptions`, and another `DeadLetterStore`.
- `packages/mcp-server/src/event-bus.ts`: exports channel/size/reconnect/publish-deadline constants, `EventHint`, client/bus/stats interfaces, and `createEventBus`.
- `packages/mcp-server/src/event-stream.ts`: exports stream constants, settings/entry/backend types, `eventStreamFromEnv`, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `StreamBackendError`, `dragonflyStreamBackend`, and `StreamStats`.
- `packages/mcp-server/src/event-sources.ts`: exports `SurfaceRule`, `EventSource`, `SilentSource`, `EVENT_SOURCES`, and `SILENT_SOURCES`. No external callers are shown in the provided sources; internal use is described under Connections.

## Contracts

- `parseIds` accepts only arrays of 1–50 strings matching `evt_[0-9a-f]{32}` and deduplicates after validation. `eventIntact` recomputes `eventHash` over the event without its `hash` field and compares it to the stored hash. `attestationBody` copies id, hash, surface, session, kind, timestamp, and `prev`, with `signature: null`.
- `eventIdDeterministicFromEnv` is true only for trimmed, case-insensitive `deterministic`. `eventSignFromEnv` and `eventSeqFromEnv` delegate to `envFlag`. Gate and schema modes accept only `shadow` and `enforce`; everything else becomes `off`.
- `gateScan` catches scanner exceptions as `{rules: [], failed: true}`; deduplicates and sorts rule names. `gateRefuses` requires `enforce` plus a finding or failure. `gateScanText` concatenates selected string fields and JSON-stringified payload, truncated to 262,144 characters.
- `checkPayload` passes non-object/array payloads, payloads without a string `action`, and unregistered `(kind, action)` pairs. Registered failures return at most 10 `path: code` issues. `schemaRefuses` requires `enforce`, a registered pair, and a failed verdict.
- `withSeq` overwrites the sequence key on object payloads and wraps scalar/array payloads as `_payload`. `seqOf` accepts only non-negative integers. `seqReport` starts runs at 0, expects increments of one, ends runs at unnumbered events, and records other numbered events as gaps.
- `EventBuffer.enqueue` dead-letters on buffer overflow before parking, and on `attempts >= maxAttempts`; reasons are truncated to 300 characters. `drain` shares one in-flight pass, preserves per-session order by blocking a session after a non-due or transiently failed entry, stops the pass on `held`, and dead-letters `refused` outcomes immediately as `exhausted` plus successors as `chain-blocked`. Transient failures increment attempts, schedule backoff, and dead-letter the session chain at the attempt ceiling. `abandonAll` converts all parked entries to `abandoned` dead letters.
- `EventBuffer.applyTransition` throws `TypeError` for keys not matching `IDEMPOTENCY_KEY_PATTERN`, returns the first result for duplicate keys, applies only `last + 1`, buffers later sequences subject to the shared `max`, flags gaps/replays, and records nothing if `apply` throws before recording. Gap `missing` lists cap at 100 and per-graph gap logs cap at 1,000.
- The `EventBuffer` dead-letter store bounds records, evicts oldest first with a stderr line, and persists through `OutboxFile` when a path is set. The separate store in `packages/mcp-server/src/event-dead-letter.ts` has no size bound in the shown code, assigns `dlq_` ids, appends JSONL when configured, holds records in memory after append failure, and skips malformed stored lines on read.
- `EventBus.publish` builds only the six hint fields, drops messages over 1,024 UTF-8 bytes, races publish against 2,000 ms, returns `false` after stop/oversize/failure, and drops a failed publisher only if it is still current. Received messages must parse and satisfy the Zod wire schema; stale generations and stopped-bus messages are ignored. Reconnect delay doubles from 1,000 ms to a 30,000 ms cap.
- Stream positions must match `digits-dash-digits`; counts must be integers from 1 to 100. `parseRange` skips entries lacking string `id`, `kind`, or `ts`, or with an invalid position. A failed stream command closes and clears the current client.

## Connections

- `packages/mcp-server/src/event-attest.ts` depends on `envFlag`, `eventHash`, and `SubstrateEvent`. `packages/mcp-server/src/event-gate.ts` depends on `findingRules` from `docs-ingest.ts`. `packages/mcp-server/src/event-buffer.ts` depends on `SubstrateEvent`, `IDEMPOTENCY_KEY_PATTERN`, and `OutboxFile`/`outboxBackoffMs`. `packages/mcp-server/src/event-dead-letter.ts` depends on Node `crypto`/`fs`/`path`, Zod, and stored-event parsing from `event.ts`.
- `packages/mcp-server/src/event-bus.ts` depends on Zod and redaction helpers. `packages/mcp-server/src/event-stream.ts` depends on Bun `RedisClient`, cache timeout, shared deadlines, `envFlag`, and redaction. `packages/mcp-server/src/event-schema.ts` depends on Node `crypto`, Zod, and event types. `packages/mcp-server/src/event-sources.ts` imports only event types in the shown code.

## Review notes

- Check the two distinct `DeadLetterStore` implementations and their different causes, bounds, record shapes, and persistence behaviour before changing either.
- Check any change to hash inputs, sequence stamping, or attestation fields against `eventIntact`, `withSeq`, `seqReport`, and stored-event compatibility.
- Check buffer changes for session-chain ordering, `held` versus `transient` versus `refused` handling, cap/eviction paths, hydration without re-bounding, and gap-log versus pending-transition bounds.
- Check gate/schema changes for fail behaviour on scanner errors, unregistered-pair pass-through, issue truncation, and exclusion of payload values from refusal/defect outputs.
- Check bus/stream changes for byte limits, stale-generation handling, reconnect and deadline behaviour, redaction of connection errors, and position/count validation before commands.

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
