<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (1/3)","sourcesHash":"e44eb2a1095850a4a904371a860c73ccb318f904cb7102bd4cf15cf3be2cfe3f","sourceSha":"8ad1bb637afeaebf5cd03b11477238c8b0dc414e","sources":["packages/mcp-server/src/fabric/backfill.ts","packages/mcp-server/src/fabric/clock-skew.ts","packages/mcp-server/src/fabric/compliance.ts","packages/mcp-server/src/fabric/consistency-events.ts","packages/mcp-server/src/fabric/consistency-live.ts","packages/mcp-server/src/fabric/consistency-tally.ts","packages/mcp-server/src/fabric/dlq.ts","packages/mcp-server/src/fabric/dragonfly-readiness.ts","packages/mcp-server/src/fabric/envelope-consumer.ts","packages/mcp-server/src/fabric/episodic.ts","packages/mcp-server/src/fabric/event-plane.ts","packages/mcp-server/src/fabric/fanout.ts","packages/mcp-server/src/fabric/fixtures.ts","packages/mcp-server/src/fabric/gather.ts"]} -->
# packages/mcp-server/src/fabric (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase gathers fabric status, evaluates compliance and consistency checks, and implements supporting delivery, backfill, readiness, and event-plane logic.

## Interface

- `packages/mcp-server/src/fabric/backfill.ts` exports `BACKFILL_PLANES`, `BACKFILL_DEFAULT_BATCH`, `BACKFILL_DEFAULT_MAX_ROWS`, `BACKFILL_MAX_ROWS`, `BackfillPorts`, `BackfillReport`, and `runBackfill`, which pages a source through injected ports and returns row, duplicate, range, and stop-reason totals.
- `packages/mcp-server/src/fabric/clock-skew.ts` exports `CLOCK_SKEW_THRESHOLD_MS`, `clockState`, `stampState`, and `classifyRows` for classifying plane clocks and row timestamps.
- `packages/mcp-server/src/fabric/compliance.ts` exports `buildFabricCompliance`, which builds named `PASS`/`FAIL`/`NOT_APPLICABLE` checks and status counts from facts, status, and suggestions.
- `packages/mcp-server/src/fabric/consistency-events.ts` exports `consistencyEvent`, `consistencyEventsOn`, `storeConsistencyEvents`, and `publishConsistencyEvents`; the latter calls the store helper when a writer is supplied.
- `packages/mcp-server/src/fabric/consistency-live.ts` exports manifest readers, `readManifests`, `planeClocks`, `planeReaders`, presence probes, `paritySample`, `forgottenEntries`, and Databend, Qdrant, and Iceberg implementations of `BackfillPorts`.
- `packages/mcp-server/src/fabric/consistency-tally.ts` exports `ConsistencyTally` with `observeRows`, `observeLag`, and `counts`.
- `packages/mcp-server/src/fabric/dlq.ts` exports `resolveMaxDeliver`, `fabricConsumerConfig`, `dlqSubjectFor`, and `handleDelivery`. `packages/mcp-server/src/fabric/envelope-consumer.ts` exports `EnvelopeConsumer`, whose `drain` calls `handleDelivery` for pulled deliveries.
- `packages/mcp-server/src/fabric/dragonfly-readiness.ts` exports readiness probes, the recorded gate verdict accessors, `makeDragonflyProbe`, `counterInvariant`, `counterGateRefusal`, and `readInfoMemory`.
- `packages/mcp-server/src/fabric/episodic.ts` exports payload construction, episodic-event parsing, supersession linking, and session/graph filtering helpers.
- `packages/mcp-server/src/fabric/event-plane.ts` exports promotion, stream-status, gap-detection, repair-range, schema-mode, transition-polling, and status-assembly functions.
- `packages/mcp-server/src/fabric/fanout.ts` exports `FanOutPublisher`, exposing `publish`, per-plane verdicts, snapshots, shadow comparisons, comparison reset, and retained-ID count.
- `packages/mcp-server/src/fabric/gather.ts` exports `within`, `gatherOutboxRow`, `gatherArchiveRow`, `gatherLagRows`, and `gatherFabricFacts`, which assembles facts from injected sources.
- `packages/mcp-server/src/fabric/fixtures.ts` exports test fact, service, and Dragonfly readiness builders.

## Contracts

- `runBackfill` validates batch and row limits with `RangeError`; maps cursor, source, plane, and cursor-save failures to distinct stop values; treats an empty page or null next cursor as exhaustion; rejects a repeated cursor as source failure; tracks seen hashes during a run; and, in apply mode, writes before saving the cursor. Dry-run mode does not call `write` or `saveCursor`.
- `clockState` returns `unknown` for null or non-finite readings and uses absolute difference; `stampState` only flags timestamps later than the observer by more than the threshold. A degraded plane clock marks all rows in `classifyRows`.
- Compliance checks return `NOT_APPLICABLE` for several absent or unconfigured readings, `FAIL` for configured direct endpoints and threshold breaches, and counts are tallied from the produced checks. The redaction check compares `redact(JSON.stringify(...))` with the original serialization.
- `handleDelivery` distinguishes JSON decode failure from handler failure, retries handler failures only below the effective delivery limit, sends decode failures directly toward dead-lettering, avoids publishing another dead letter for an already-DLQ subject, and treats only specific publish result shapes as landed. Unlanded publication leads to `nak` and `dlq-unavailable`; broker-operation failures are caught.
- The Dragonfly probe returns verdict objects for unconfigured, unavailable, degraded, and ok states; missing INFO fields produce null metrics, while ping or write round-trip failures produce `unavailable`. Eviction comparison uses process-local baseline state.
- `FanOutPublisher` rejects empty plane lists, duplicate names, an off primary, and invalid tracking limits. Off secondaries are skipped; enforce-secondary failure is deferred until other secondaries are attempted and then thrown; a failed shadow primary still requires an enforce acceptance for overall success.
- `within` converts deadline expiry to `timeout` and thrown work to `failed`. `gatherFabricFacts` applies per-source deadlines and represents failed reads through null, unavailable, absent, or reason-bearing fields according to each source type.
- Episodic parsing requires `episodic: true`, non-empty payload fields, and non-null session and graph IDs. When multiple records supersede the same predecessor, the first in input order wins.

## Connections

These files depend on shared fabric types and status/lag/governance helpers, redaction and environment-flag utilities, audit and observability packages, NATS JetStream types, and plane, store, ledger, embedding, Iceberg, and Databend adapters—most extensively in `packages/mcp-server/src/fabric/consistency-live.ts` and `packages/mcp-server/src/fabric/gather.ts`.

## Review notes

Check cursor advancement and write/save ordering in backfill changes; threshold boundaries and null handling in clock, compliance, and lag logic; whether new findings or report fields can carry payloads, URLs, or error text; DLQ publish-result classification and delivery-count handling; FanOut verdict and comparison accounting after failures; Dragonfly baseline and gate-verdict mutation; and whether absent, failed, and timed-out gather sources remain distinguishable.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/cache.ts`
- `packages/mcp-server/src/cross-layer-reconcile-run.ts`
- `packages/mcp-server/src/cross-resource-run.ts`
- `packages/mcp-server/src/dataplane-router.ts`
- `packages/mcp-server/src/dataplane/features/events/health.ts`
- `packages/mcp-server/src/dataplane/features/substrate/calls.ts`
- `packages/mcp-server/src/dataplane/features/substrate/completeness.ts`
- `packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts`
- `packages/mcp-server/src/dataplane/hooks/rooms.ts`
- `packages/mcp-server/src/dataplane/hooks/substrate.ts`
- `packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts`
- `packages/mcp-server/src/extra-planes.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/planes/cloud.ts`
- `packages/mcp-server/src/planes/nats.ts`
- `packages/mcp-server/src/session-registry.ts`
- `scripts/dashboards.ts`
- `scripts/expiry-dry-run.ts`
- `scripts/fabric-coverage-check.ts`
- `scripts/fabric-replay.ts`

## Files

- `packages/mcp-server/src/fabric/backfill.ts`
- `packages/mcp-server/src/fabric/clock-skew.ts`
- `packages/mcp-server/src/fabric/compliance.ts`
- `packages/mcp-server/src/fabric/consistency-events.ts`
- `packages/mcp-server/src/fabric/consistency-live.ts`
- `packages/mcp-server/src/fabric/consistency-tally.ts`
- `packages/mcp-server/src/fabric/dlq.ts`
- `packages/mcp-server/src/fabric/dragonfly-readiness.ts`
- `packages/mcp-server/src/fabric/envelope-consumer.ts`
- `packages/mcp-server/src/fabric/episodic.ts`
- `packages/mcp-server/src/fabric/event-plane.ts`
- `packages/mcp-server/src/fabric/fanout.ts`
- `packages/mcp-server/src/fabric/fixtures.ts`
- `packages/mcp-server/src/fabric/gather.ts`
