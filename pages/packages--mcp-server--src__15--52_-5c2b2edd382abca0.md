<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/52)","sourcesHash":"b6e0024dccd98fff1f061ae6a8de9346c75cb4ada0997dc0486b6bd22ddb21f6","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/episode-consolidation.ts","packages/mcp-server/src/event-ack.ts","packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts","packages/mcp-server/src/event-sources.ts","packages/mcp-server/src/event-stream.ts"]} -->
# packages/mcp-server/src (15/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase handles episodic memory consolidation and the substrate event ledger's acknowledgement, integrity, ordering, buffering, and announcement guarantees.

### Interface

No external callers are shown in the given source; the following are the exported surfaces.

- `packages/mcp-server/src/episode-consolidation.ts`: `EpisodeEntry`, `EpisodeGroup`, `ClusterOptions`, `clusterEpisodes`, `SUMMARY_MAX_CHARS`, `ComposedSummary`, `composeSummary`, `ConsolidationMode`, `ConsolidationReport`, `runConsolidation`.
- `packages/mcp-server/src/event-ack.ts`: `EVENT_ACK_ACTION`, `ACK_OUTCOMES`, `AckOutcome`, `ACK_REASON_MAX`, `ACK_READ_LIMIT`, `eventAckFromEnv`, `ackSession`, `AckInput`, `AckParse`, `parseAck`, `AckRow`, `Ack`, `foldAcks`, `countByOutcome`, `isRepeat`.
- `packages/mcp-server/src/event-attest.ts`: `ATTEST_MAX_IDS`, `ATTESTATION_TYPE`, `eventSignFromEnv`, `Attestation`, `eventIntact`, `attestationBody`, `IdsParse`, `parseIds`.
- `packages/mcp-server/src/event-buffer.ts`: buffer/dead-letter constants, `BufferedEvent`, `DeadLetterCause`, `DeadLetter`, `EventDelivery`, `EnqueueOutcome`, `sealOnto`, `DeadLetterStore`, `GapKind`, `GapRecord`, `TransitionApplyResult`, `EventBuffer`, `EventBufferStats`.
- `packages/mcp-server/src/event-bus.ts`: `EVENT_BUS_CHANNEL`, `MAX_HINT_BYTES`, reconnect/publish constants, `EventHint`, `EventBusClient`, `EventBus`, `EventBusStats`, `MeasuredEventBus`, `EventBusDeps`, `createEventBus`.
- `packages/mcp-server/src/event-dead-letter.ts`: `DEAD_LETTER_REASONS`, `DeadLetterReason`, `DeadLetterCandidate`, `StoredDeadLetter`, `DeadLetterRecord`, `DeadLetterOptions`, and a second `DeadLetterStore` distinct from the one in `packages/mcp-server/src/event-buffer.ts`.
- `packages/mcp-server/src/event-gate.ts`: `EVENT_GATE_ACTION`, `EventGateMode`, `parseEventGateMode`, `GATE_SCAN_MAX_CHARS`, `gateScanText`, `GateVerdict`, `gateScan`, `gateRefuses`, `gateFinding`, `gateRefusalText`, `defectPayload`.
- `packages/mcp-server/src/event-id.ts`: `eventIdDeterministicFromEnv`. `packages/mcp-server/src/event-outbox.ts`: subject/sweep constants, `eventOutboxFromEnv`, `eventDedupeKey`, `eventSubject`, `announcement`, `planSweep`, `newStats`.
- `packages/mcp-server/src/event-schema.ts`: mode/parser, `PAYLOAD_SCHEMAS`, `schemaDigest`, `checkPayload`, `unregisteredPair`, `schemaRefuses`, `schemaRefusalText`, `schemaDefectPayload`, `describeSchemas`. `packages/mcp-server/src/event-seq.ts`: `EVENT_SEQ_KEY`, `eventSeqFromEnv`, `withSeq`, `seqOf`, `nextSeq`, `seqReport`.
- `packages/mcp-server/src/event-sources.ts`: `SurfaceRule`, `EventSource`, `SilentSource`, `EVENT_SOURCES`, `SILENT_SOURCES`, each source exposing `sample()`.
- `packages/mcp-server/src/event-stream.ts`: stream constants, `eventStreamFromEnv`, `StreamEntry`, `StreamBackend`, `parsePosition`, `positionBefore`, `parseCount`, `parseRange`, `StreamBackendError`, `dragonflyStreamBackend`, `StreamStats`.

### Contracts

- `clusterEpisodes` is greedy in input order against each group's first member, using cosine `>=` threshold (default `0.9`), `minMembers` default `3`, `maxMembers` default `8`; smaller groups are dropped. `composeSummary` returns `null` if no non-empty member ids or no body text, sorts by `createdAt` then `id`, clips per-member and total text, and passes output through `redact`. `runConsolidation` returns zeroed report for `off`, increments `planned` without calling `observe` for `shadow`, and for `enforce` counts `observed`/`refused` (`input-refused`, `space-refused`, `not-configured`)/`failed`, breaking the loop on `breaker-open`.
- `parseAck` requires `evt_` plus 32 hex chars, an outcome in `ACK_OUTCOMES`, a non-empty reason for `declined`/`failed`, and a consumer matching the lowercase pattern (default `default`); reason is redacted and truncated to `ACK_REASON_MAX`. `foldAcks` keeps the latest row per surface/consumer key in input order, skipping malformed rows.
- `eventIntact` recomputes `eventHash` over the event without `hash` and compares. `parseIds` requires 1–50 ids matching the event-id pattern and deduplicates.
- `EventBuffer.enqueue` dead-letters on `overflow` when at `max` and on `exhausted` when attempts already reach `maxAttempts`; `drain` processes in insertion order, blocks a session after a not-due or transient failure, spends no attempt on `held`, dead-letters `refused` immediately, and dead-letters successors as `chain-blocked` after exhaustion. `applyTransition` throws `TypeError` for a key failing `IDEMPOTENCY_KEY_PATTERN`, returns the first result for a duplicate key, applies only `last+1`, buffers and flags higher seqs as `gap`, flags lower/equal seqs as `replayed_seq`; if `apply` throws, nothing is recorded.
- `DeadLetterStore` in `packages/mcp-server/src/event-buffer.ts` evicts oldest over `max` with a stderr line; the store in `packages/mcp-server/src/event-dead-letter.ts` has no eviction in the shown code, holds records in memory when no path is set or flush fails, and `durable` is true only with a path and no held records.
- The event bus builds hints from six named fields only, drops hints over `MAX_HINT_BYTES` UTF-8 bytes, returns `false` rather than throwing from `publish` on failure, enforces `PUBLISH_DEADLINE_MS` via timer race, ignores malformed/oversize inbound messages, and reconnects with backoff from `RECONNECT_MIN_MS` to `RECONNECT_MAX_MS`.
- `gateRefuses` and `schemaRefuses` are true only in `enforce` mode; a failed gate scan counts as a finding. `checkPayload` passes unregistered pairs and non-object payloads, and caps issues at `EVENT_SCHEMA_MAX_ISSUES` as `path: code` strings.
- `withSeq` overwrites the sequence key, wrapping non-object payloads as `_payload`; `seqReport` starts a run at `0`, flags any other discontinuity, and ends a run at an unnumbered event.
- `parsePosition` accepts only `digits-digits` or empty/null; `parseCount` accepts integers 1–`STREAM_READ_MAX`; `parseRange` skips entries missing string `id`/`kind`/`ts`.

### Connections

`packages/mcp-server/src/episode-consolidation.ts` depends on `node:crypto`, `./anda/port.ts`, `./redact.ts`, `./recall-enhance.ts`. Event files depend on `./types.ts`, `./event.ts` (`eventHash`, patterns, `parseStoredLine`, `StoredEvent`), `./env-flag.ts`, `./redact.ts`, `./outbox-file.ts`, `./event-seq.ts`, `./docs-ingest.ts`, `./deadline.ts`, `./cache.ts`, `zod`, `node:fs`/`node:path`/`node:crypto`, and `bun`'s `RedisClient`.

### Review notes

Check clustering threshold/min/max defaults and seed-only comparison; summary provenance, clipping, redaction, and idempotency-key inputs; `breaker-open` break behaviour; ack/event-id regexes and reason requirements; hash recomputation in `eventIntact` and `sealOnto`; per-session ordering, `unchained` propagation, and cap handling in `EventBuffer`; divergence between the two `DeadLetterStore` implementations; bus deadline, generation guard, and reconnect reset; enforce-only refusal in gate/schema and that defect payloads carry no values; schema changes requiring version/digest updates in `PAYLOAD_SCHEMAS`; and stream position ordering and approximate `MAXLEN ~` trimming.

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
