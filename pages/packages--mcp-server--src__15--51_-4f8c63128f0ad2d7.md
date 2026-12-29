<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/51)","sourcesHash":"b6e0024dccd98fff1f061ae6a8de9346c75cb4ada0997dc0486b6bd22ddb21f6","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/episode-consolidation.ts","packages/mcp-server/src/event-ack.ts","packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (15/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements episodic consolidation and the substrate event ledger's acknowledgement, integrity, buffering, gating, sequencing, announcement, and streaming helpers.

## Interface

- `packages/mcp-server/src/episode-consolidation.ts`: `clusterEpisodes`, `composeSummary`, `runConsolidation`, types `EpisodeEntry`, `EpisodeGroup`, `ClusterOptions`, `ComposedSummary`, `ConsolidationMode`, `ConsolidationReport`, and `SUMMARY_MAX_CHARS`.
- `packages/mcp-server/src/event-ack.ts`: `eventAckFromEnv`, `ackSession`, `parseAck`, `foldAcks`, `countByOutcome`, `isRepeat`, constants `EVENT_ACK_ACTION`, `ACK_OUTCOMES`, `ACK_REASON_MAX`, `ACK_READ_LIMIT`, and types `AckInput`, `AckParse`, `AckRow`, `Ack`.
- `packages/mcp-server/src/event-attest.ts`: `eventSignFromEnv`, `eventIntact`, `attestationBody`, `parseIds`, `ATTEST_MAX_IDS`, `ATTESTATION_TYPE`, and `Attestation`.
- `packages/mcp-server/src/event-buffer.ts`: `sealOnto`, `DeadLetterStore`, `EventBuffer`, `applyTransition` via the class, defaults `DEFAULT_EVENT_BUFFER_MAX`, `DEFAULT_EVENT_BUFFER_MAX_ATTEMPTS`, `DEFAULT_DEAD_LETTER_MAX`, `EVENT_DRAIN_TICK_MS`, and delivery, gap, dead-letter, and statistics types.
- `packages/mcp-server/src/event-bus.ts`: `createEventBus`, interfaces `EventHint`, `EventBusClient`, `EventBus`, `MeasuredEventBus`, `EventBusDeps`, `EventBusStats`, and channel, size, reconnect, and deadline constants.
- `packages/mcp-server/src/event-dead-letter.ts`: a separate `DeadLetterStore`, `DEAD_LETTER_REASONS`, `DeadLetterCandidate`, `StoredDeadLetter`, and `DeadLetterRecord`.
- `packages/mcp-server/src/event-gate.ts`: `parseEventGateMode`, `gateScanText`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, `defectPayload`, `EVENT_GATE_ACTION`, `GATE_SCAN_MAX_CHARS`.
- `packages/mcp-server/src/event-id.ts`: `eventIdDeterministicFromEnv`.
- `packages/mcp-server/src/event-outbox.ts`: `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `announcement`, `planSweep`, `newStats`, and sweep constants.
- `packages/mcp-server/src/event-schema.ts`: `PAYLOAD_SCHEMAS`, `schemaDigest`, `checkPayload`, `unregisteredPair`, `schemaRefuses`, `schemaRefusalText`, `schemaDefectPayload`, `describeSchemas`, and mode and action constants.
- `packages/mcp-server/src/event-seq.ts`: `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, `seqReport`, and `EVENT_SEQ_KEY`.
- `packages/mcp-server/src/event-sources.ts`: `EVENT_SOURCES`, `SILENT_SOURCES`, `EventSource`, `SilentSource`, and `SurfaceRule`.
- `packages/mcp-server/src/event-stream.ts`: `eventStreamFromEnv`, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `dragonflyStreamBackend`, `StreamBackendError`, stream settings, entry, backend, and statistics types.

No callers outside these files are shown in the supplied source.

## Contracts

`clusterEpisodes` greedily assigns each entry to the first group whose seed reaches the threshold, default `0.9`, caps groups at `maxMembers` default `8`, and drops groups below `minMembers` default `3`. `composeSummary` returns `null` for no non-empty member ids or no body text, orders by `createdAt` then `id`, clips and redacts text, appends source ids, and derives a 32-character idempotency key from space and sorted ids. `runConsolidation` returns zeroes for `off`, plans without observing for `shadow`, and for `enforce` counts observed, refused for `input-refused`, `space-refused`, or `not-configured`, and other failures, breaking on `breaker-open`.

`parseAck` requires `evt_` plus 32 hex characters, an outcome in `ACK_OUTCOMES`, a non-empty reason for non-`applied` outcomes, and a consumer matching its pattern or `default`; it redacts and truncates reason to 240 characters. `foldAcks` skips malformed rows and keeps the latest row per surface and consumer. `parseIds` requires 1 to 50 valid event ids and deduplicates them. `eventIntact` recomputes `eventHash` over the event without its stored hash. `GATE_SCAN_MAX_CHARS` truncates gate input; `gateRefuses` is true only in `enforce` with findings or scan failure. Schema refusal likewise requires `enforce`, a registered pair, and a failed check; unregistered or unreadable payloads pass. `eventIdDeterministicFromEnv` is true only for exact `deterministic` after trim and lowercase.

In `packages/mcp-server/src/event-buffer.ts`, overflow dead-letters only the new event, exhaustion or deterministic refusal dead-letters the event and its session successors as `chain-blocked`, `held` stops a drain without spending attempts, and per-session ordering blocks later events after a non-due or failed entry. `applyTransition` rejects keys failing `IDEMPOTENCY_KEY_PATTERN`, returns the first result for duplicates, applies only `last + 1`, buffers and flags future sequences subject to the buffer cap, flags earlier sequences as replayed, and records nothing if `apply` throws. Its `DeadLetterStore` evicts oldest records over `max` with a stderr line. In `packages/mcp-server/src/event-dead-letter.ts`, `record` builds a `dlq_` record, writes to stderr, attempts append, and keeps records in memory on failure.

The event bus returns `null` when disabled or URL-blank, builds hints from six named fields, drops messages over 1024 bytes, enforces a 2000 ms publish deadline, ignores oversize or malformed inbound messages, and reconnects from 1000 ms doubling to 30000 ms. The stream backend uses only `XADD` and `XRANGE`, validates positions as digits-dash-digits, bounds counts to 1..100, skips malformed range entries, and closes a failed client.

## Connections

`packages/mcp-server/src/episode-consolidation.ts` depends on `node:crypto`, `./anda/port.ts`, `./redact.ts`, and `./recall-enhance.ts`. `packages/mcp-server/src/event-buffer.ts` depends on `./types.ts`, `./event.ts`, `./event-seq.ts`, and `./outbox-file.ts`. `packages/mcp-server/src/event-bus.ts` depends on `zod` and `./redact.ts`. `packages/mcp-server/src/event-stream.ts` depends on Bun `RedisClient`, `./cache.ts`, `./deadline.ts`, `./env-flag.ts`, and `./redact.ts`. `packages/mcp-server/src/event-sources.ts` imports only `./types.ts`.

## Review notes

Check threshold, member limits, and seed-based clustering changes against ordering determinism. Check any change to summary composition for empty-provenance and empty-body returns, redaction, clipping, and idempotency-key stability. Check ack, gate, schema, and sequence changes for mode parsing, registered-pair scope, and whether failures become refusals or only records. Check buffer changes for session tail maintenance, `rechain` hash recomputation, dead-letter causes, file rewrite behaviour, and gap-log bounds separately from pending-delivery bounds. Check bus and stream changes for byte limits, deadline handling, generation checks on stale callbacks, and that extra caller fields cannot reach the wire.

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

- `packages/mcp-server/src/episode-consolidation.ts`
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
