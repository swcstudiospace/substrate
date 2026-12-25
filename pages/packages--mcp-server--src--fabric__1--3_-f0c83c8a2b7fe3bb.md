<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (1/3)","sourcesHash":"fef8ae5c005b6fe23d41ab5d9b44ea6e9ed31df8db246ea0e324382ae5104f74","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/fabric/backfill.ts","packages/mcp-server/src/fabric/clock-skew.ts","packages/mcp-server/src/fabric/compliance.ts","packages/mcp-server/src/fabric/consistency-events.ts","packages/mcp-server/src/fabric/consistency-live.ts","packages/mcp-server/src/fabric/consistency-tally.ts","packages/mcp-server/src/fabric/dlq.ts","packages/mcp-server/src/fabric/dragonfly-readiness.ts","packages/mcp-server/src/fabric/envelope-consumer.ts","packages/mcp-server/src/fabric/episodic.ts","packages/mcp-server/src/fabric/fanout.ts","packages/mcp-server/src/fabric/fixtures.ts","packages/mcp-server/src/fabric/gather.ts"]} -->
# packages/mcp-server/src/fabric (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase gathers fabric health and compliance facts, checks consistency and clock skew across data planes, backfills derived planes, and handles fabric message delivery and dead-lettering.

## Interface

- `packages/mcp-server/src/fabric/backfill.ts` exports `BACKFILL_PLANES`, `BACKFILL_DEFAULT_BATCH`, `BACKFILL_DEFAULT_MAX_ROWS`, `BACKFILL_MAX_ROWS`, `BackfillItem`, `BackfillPorts`, `BackfillRange`, `BackfillReport`, `BackfillOptions`, and `runBackfill`, which pages a source through injected ports.
- `packages/mcp-server/src/fabric/clock-skew.ts` exports `CLOCK_SKEW_THRESHOLD_MS`, `clockState`, `stampState`, and `classifyRows`.
- `packages/mcp-server/src/fabric/compliance.ts` exports `buildFabricCompliance`, assembling fixed checks plus one `resource-state.*` check per resource row.
- `packages/mcp-server/src/fabric/consistency-events.ts` exports `consistencyEvent`, `consistencyEventsOn`, `storeConsistencyEvents`, and `publishConsistencyEvents`; the last is called with a nullable writer and a `json` flag.
- `packages/mcp-server/src/fabric/consistency-live.ts` exports manifest readers including `readManifests`, `timescaleManifest`, `databendManifest`, and `icebergManifest`, plus `planeClocks`, `planeReaders`, presence probes, `paritySample`, `forgottenEntries`, and the `databendBackfill`, `qdrantBackfill`, and `icebergBackfill` port factories.
- `packages/mcp-server/src/fabric/consistency-tally.ts` exports `ConsistencyTally` with `observeRows`, `observeLag`, and `counts`.
- `packages/mcp-server/src/fabric/dlq.ts` exports `fabricConsumerConfig`, `resolveMaxDeliver`, `dlqSubjectFor`, and `handleDelivery`; `packages/mcp-server/src/fabric/envelope-consumer.ts` exports `EnvelopeConsumer`, whose `drain` calls `handleDelivery` per pulled delivery.
- `packages/mcp-server/src/fabric/dragonfly-readiness.ts` exports `probeDragonflyReadiness`, `dragonflyGateVerdict`, `makeDragonflyProbe`, `counterInvariant`, `counterGateRefusal`, `readInfoMemory`, and baseline/gate test seams.
- `packages/mcp-server/src/fabric/episodic.ts` exports payload, parsing, supersession, and grouping helpers for episodic records; `packages/mcp-server/src/fabric/fanout.ts` exports `FanOutPublisher`.
- `packages/mcp-server/src/fabric/fixtures.ts` exports test fact builders; `packages/mcp-server/src/fabric/gather.ts` exports `within`, `gatherOutboxRow`, `gatherArchiveRow`, `gatherLagRows`, and `gatherFabricFacts`.

## Contracts

- `runBackfill` validates `batch` and `maxRows` as safe integers in range or throws `RangeError`. In dry-run mode it calls neither `write` nor `saveCursor`; in apply mode it writes fresh items before saving a non-null page cursor. Empty pages stop as `exhausted`, a repeated cursor as `source-failed`, and port failures map to `source-failed`, `plane-failed`, or `cursor-failed` by stage. `complete` is true only for `exhausted`. Duplicates are filtered by plane-held hashes and an in-run `seen` set.
- `clockState` and `stampState` return `unknown` for null or non-finite inputs; `stampState` flags only stamps ahead of observation by more than the threshold. `classifyRows` applies a `degraded-skew` plane clock to every row, otherwise each row's stamp result.
- `buildFabricCompliance` counts only `PASS`, `FAIL`, and `NOT_APPLICABLE` check results; several checks return `NOT_APPLICABLE` for missing or unconfigured readings.
- `handleDelivery` parses JSON, acks on handler success, naks handler failures before the delivery limit, dead-letters decode failures without retry, and terminates deliveries already on a `fabric.dlq.*` subject instead of publishing another dead letter. `landedOk` accepts only `undefined`, `true`, `{ok: true}` without a non-null `error`, or a PubAck-shaped `{stream, seq}`; other publish results cause a nak and `dlq-unavailable`.
- `FanOutPublisher` rejects empty plane lists, duplicate names, an `off` primary, and non-positive `maxTrackedMessages`. Its retained dedupe sets evict paired ids first and are bounded per set.
- `within` resolves `{ok: false, reason: "timeout" | "failed"}` rather than rejecting; `gatherFabricFacts` applies per-source deadlines and substitutes unavailable or null readings field by field.
- Episodic parsing returns `null` unless required payload fields and `session_id`/`graph_id` are present; `episodicPayload` truncates `summary` and `provenance` to exported caps, and the first linker wins in `supersessionChain`.

## Connections

- `packages/mcp-server/src/fabric/compliance.ts` depends on `auditMode` from `@​substrate/audit`, `redact` from `../redact.ts`, constants and types from `./types.ts`, and `configuredEndpointClasses` from `./status.ts`.
- `packages/mcp-server/src/fabric/consistency-live.ts` depends on stores and planes under `../planes/`, plus `../event.ts`, `../embedding-sync.ts`, `../iceberg-lakehouse.ts`, `../ledger-period-archive.ts`, `../memory-forget*.ts`, and `../vector-collections.ts`.
- `packages/mcp-server/src/fabric/dlq.ts` depends on `@​nats-io/jetstream`, `NatsDelivery` from `../planes/nats.ts`, and `subjectFamily` from `./subjects.ts`; `packages/mcp-server/src/fabric/envelope-consumer.ts` also uses `../planes/nats.ts` subject constants and `./subjects.ts` resolution.
- `packages/mcp-server/src/fabric/gather.ts` depends on `./status.ts`, `./lag.ts`, and `./governance.ts`; `packages/mcp-server/src/fabric/consistency-tally.ts` maps `LagPlane` values from `./lag.ts` to router `DataClass` values.

## Review notes

- Check cursor ordering in `runBackfill` and each backfill factory: writes must stay before `saveCursor`, and repeated-page handling must keep hash-based deduplication intact.
- Check any new compliance or consistency evidence string for identifiers beyond names, counts, ids, and hashes already constructed in the code, and verify missing readings still map to `NOT_APPLICABLE` or `unknown` where the existing branches do so.
- Check delivery-limit changes against both `fabricConsumerConfig` and `handleDelivery`, including missing `deliveryCount`, DLQ-subject deliveries, and publish results at the `landedOk` boundary.
- Check fan-out changes for deferred enforce failures, shadow-primary handling, and comparison counting after retries or eviction.
- Check gather changes for deadline isolation: one source timing out or throwing must not change another source's row.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/cache.ts`
- `packages/mcp-server/src/cross-layer-reconcile-run.ts`
- `packages/mcp-server/src/cross-resource-run.ts`
- `packages/mcp-server/src/dataplane-router.ts`
- `packages/mcp-server/src/extra-planes.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/planes/cloud.ts`
- `packages/mcp-server/src/planes/nats.ts`
- `packages/mcp-server/src/session-registry.ts`
- `scripts/dashboards.ts`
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
- `packages/mcp-server/src/fabric/fanout.ts`
- `packages/mcp-server/src/fabric/fixtures.ts`
- `packages/mcp-server/src/fabric/gather.ts`
