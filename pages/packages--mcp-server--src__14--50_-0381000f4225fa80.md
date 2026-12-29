<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/50)","sourcesHash":"b6e0024dccd98fff1f061ae6a8de9346c75cb4ada0997dc0486b6bd22ddb21f6","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/episode-consolidation.ts","packages/mcp-server/src/event-ack.ts","packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (14/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides event validation, ordering, buffering, delivery, acknowledgement, attestation, announcement and streaming support for the substrate ledger, plus clustering of episodic memories into consolidated summaries.

## Interface

`packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, `runConsolidation`, `SUMMARY_MAX_CHARS` and related types. `runConsolidation` calls the first two and, in `enforce` mode, `port.observe`.

`packages/mcp-server/src/event-ack.ts` exports `eventAckFromEnv`, `ackSession`, `parseAck`, `foldAcks`, `countByOutcome`, `isRepeat` and outcome constants. `packages/mcp-server/src/event-attest.ts` exports `eventSignFromEnv`, `eventIntact`, `attestationBody` and `parseIds`. `packages/mcp-server/src/event-gate.ts` exports mode parsing, `gateScanText`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText` and `defectPayload`. `packages/mcp-server/src/event-schema.ts` exports `PAYLOAD_SCHEMAS`, `schemaDigest`, `checkPayload`, `unregisteredPair`, `schemaRefuses`, `schemaRefusalText`, `schemaDefectPayload` and `describeSchemas`. `packages/mcp-server/src/event-seq.ts` exports `withSeq`, `seqOf`, `nextSeq` and `seqReport`. `packages/mcp-server/src/event-id.ts` exports `eventIdDeterministicFromEnv`, and `packages/mcp-server/src/event-outbox.ts` exports settings parsing, `announcement`, `planSweep` and `newStats`.

`packages/mcp-server/src/event-buffer.ts` exports `EventBuffer`, a `DeadLetterStore`, `sealOnto` and buffer constants. `packages/mcp-server/src/event-dead-letter.ts` separately exports another `DeadLetterStore`, `DEAD_LETTER_REASONS` and `StoredDeadLetter`. `packages/mcp-server/src/event-bus.ts` exports `createEventBus` and bus interfaces; `packages/mcp-server/src/event-stream.ts` exports `eventStreamFromEnv`, `parsePosition`, `parseCount`, `parseRange`, `dragonflyStreamBackend` and `StreamBackendError`. `packages/mcp-server/src/event-sources.ts` exports `EVENT_SOURCES` and `SILENT_SOURCES` tables with a `sample()` on each event source.

## Contracts

`clusterEpisodes` is greedy in input order against each group’s first member, defaulting to cosine `0.9`, minimum `3` and maximum `8`; smaller groups are dropped. `composeSummary` returns `null` when no member has a non-empty id or no text remains, orders by `createdAt` then `id`, includes member ids in the text, applies `redact`, and derives its idempotency key from the space and sorted ids. `runConsolidation` returns zeroed counts for `off`, plans without observing for `shadow`, and for `enforce` counts `observed`, selected `refused` reasons and other failures; it breaks after `breaker-open`.

`parseAck` requires an `evt_` id with 32 hex characters, a known outcome, a reason for non-`applied` outcomes, and a matching `consumer` name or `default`; it redacts and truncates the reason. `foldAcks` keeps the latest valid row per surface/consumer, preserving replacement order through delete-and-set. `parseIds` accepts 1–50 valid event ids and deduplicates them. `eventIntact` recomputes `eventHash` over the event without its stored `hash`.

`EventBuffer.enqueue` dead-letters on capacity overflow or exhausted attempts, otherwise parks the event and tracks each session’s tail. `drain` preserves session order by blocking a session after a non-due or failed entry; `held` stops the pass, deterministic refusal dead-letters the entry and its parked session successors as `chain-blocked`, and transient failure increments attempts and schedules backoff. `applyTransition` throws `TypeError` for an invalid idempotency key, returns the first result for a duplicate key, applies only `last + 1`, buffers and flags later sequences subject to capacity, and flags earlier sequences as replayed. `DeadLetterStore` in `packages/mcp-server/src/event-buffer.ts` evicts oldest records over its maximum; the store in `packages/mcp-server/src/event-dead-letter.ts` keeps records in memory when file append fails.

Gate and schema checks only refuse under `enforce`; unregistered schema pairs pass, scanner failure is represented as `failed`, and reported schema issues are limited to field paths and rule codes. `seqReport` starts a run at sequence `0`, expects increments of one, ends a run at an unnumbered event, and records gaps. Bus hints are constructed from six fields, dropped when over 1,024 UTF-8 bytes, and ignored when malformed. Stream positions must match `<​digits>-<​digits>`, and counts must be 1–100.

## Connections

`packages/mcp-server/src/episode-consolidation.ts` depends on `NexusPort`, `redact` and `cosine`. Event modules depend on `envFlag`, `redact`, `eventHash`, `withSeq`, `findingRules`, `OutboxFile` and shared types. `packages/mcp-server/src/event-buffer.ts` uses `OutboxFile` for optional persistence; `packages/mcp-server/src/event-bus.ts` uses an injected client factory, timers, clock and logger; `packages/mcp-server/src/event-stream.ts` uses Bun’s `RedisClient`, cache command timeouts and shared deadlines. `packages/mcp-server/src/event-sources.ts` imports only types from `packages/mcp-server/src/types.ts`.

## Review notes

Check any threshold, size, attempt or eviction changes against ordering and loss behaviour, especially session tails, `chain-blocked` successors, gap buffering and the two distinct `DeadLetterStore` implementations. Verify redaction and bounded fields still apply to summaries, acknowledgement reasons, gate/schema defect payloads, bus errors and stream errors. Confirm mode parsing still defaults unknown values to `off`, unregistered schema pairs still pass, and changes to `PAYLOAD_SCHEMAS` also update version and digest expectations. For stream and bus changes, check generation/reconnect handling, publish deadlines, oversize handling and stale-position behaviour.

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
