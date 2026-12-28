<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (1/3)","sourcesHash":"5c41fc03d60af65501cf85179e2a1041bd4f988c87bd278d67a831ac9640a174","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/fabric/backfill.ts","packages/mcp-server/src/fabric/clock-skew.ts","packages/mcp-server/src/fabric/compliance.ts","packages/mcp-server/src/fabric/consistency-events.ts","packages/mcp-server/src/fabric/consistency-live.ts","packages/mcp-server/src/fabric/consistency-tally.ts","packages/mcp-server/src/fabric/dlq.ts","packages/mcp-server/src/fabric/dragonfly-readiness.ts","packages/mcp-server/src/fabric/envelope-consumer.ts","packages/mcp-server/src/fabric/episodic.ts","packages/mcp-server/src/fabric/fanout.ts","packages/mcp-server/src/fabric/fixtures.ts","packages/mcp-server/src/fabric/gather.ts"]} -->
# packages/mcp-server/src/fabric (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/fabric` gathers fabric health and coverage facts, judges them for compliance and cross-plane consistency, and provides bounded backfill, fan-out publishing, and dead-letter handling for fabric messaging.

## Interface

- `packages/mcp-server/src/fabric/gather.ts` exports `within`, `gatherOutboxRow`, `gatherArchiveRow`, `gatherLagRows`, and `gatherFabricFacts`, plus deadline constants; `packages/mcp-server/src/fabric/compliance.ts` exports only `buildFabricCompliance`, which builds checks from facts, status, and suggestions.
- `packages/mcp-server/src/fabric/backfill.ts` exports `BACKFILL_PLANES`, batch and row-cap constants, the `BackfillPorts`, `BackfillItem`, `BackfillReport`, and `BackfillOptions` types, and `runBackfill`; `packages/mcp-server/src/fabric/consistency-live.ts` supplies concrete ports via `databendBackfill`, `qdrantBackfill`, and `icebergBackfill`, alongside manifest readers (`readManifests` and per-store variants), `planeClocks`, `planeReaders`, presence probes, `paritySample`, and `forgottenEntries`.
- `packages/mcp-server/src/fabric/clock-skew.ts` exports `CLOCK_SKEW_THRESHOLD_MS`, `clockState`, `stampState`, and `classifyRows`; `packages/mcp-server/src/fabric/consistency-events.ts` exports `consistencyEvent`, `consistencyEventsOn`, `storeConsistencyEvents`, and `publishConsistencyEvents`; `packages/mcp-server/src/fabric/consistency-tally.ts` exports `ConsistencyTally` with `observeRows`, `observeLag`, and `counts`.
- `packages/mcp-server/src/fabric/dlq.ts` exports `resolveMaxDeliver`, `fabricConsumerConfig`, `dlqSubjectFor`, and `handleDelivery`; `packages/mcp-server/src/fabric/envelope-consumer.ts` exports `EnvelopeConsumer`, which calls `handleDelivery` per pulled delivery; `packages/mcp-server/src/fabric/fanout.ts` exports `FanOutPublisher`; `packages/mcp-server/src/fabric/dragonfly-readiness.ts` exports the probe, gate verdict, and counter-invariant helpers; `packages/mcp-server/src/fabric/episodic.ts` exports payload, parsing, and supersession helpers; `packages/mcp-server/src/fabric/fixtures.ts` exports test fact builders.

## Contracts

- `runBackfill` validates `batch` and `maxRows` as safe integers in range, throwing `RangeError` otherwise. It loads a cursor first, stops with distinct `BackfillStop` values for source, plane, and cursor failures, and only in apply mode calls `write` and then `saveCursor`. Freshness is decided by content hash against both the plane's `existing` set and a per-run `seen` set, so repeats in one run count as duplicates. A page returning the cursor it was given stops as `source-failed`; an empty page or a null next cursor stops as `exhausted`.
- `clockState` and `stampState` return `unknown` for null or non-finite inputs. `clockState` flags absolute skew above the threshold; `stampState` flags only stamps ahead of the observer. `classifyRows` propagates a skewed plane clock to every row.
- `buildFabricCompliance` returns `PASS`, `FAIL`, or `NOT_APPLICABLE` per check with tallied counts; missing or unconfigured readings yield `NOT_APPLICABLE` in the checks shown, and evidence strings are built from names, enums, and counts.
- `handleDelivery` never rejects: handler success acks, handler failure before the delivery limit naks with backoff, undecodable payloads skip retry, and deliveries already on a `fabric.dlq.*` subject are terminated rather than re-dead-lettered. A dead letter counts as landed only for the result shapes accepted by its internal check; otherwise the original delivery is nak'd and the outcome is `dlq-unavailable`.
- `FanOutPublisher` rejects empty plane lists, duplicate names, an `off` primary, and a non-positive tracking cap in its constructor. `gatherFabricFacts` and its helpers convert per-source timeouts and throws into per-plane `timeout` or `failed` readings rather than rejecting.

## Connections

- `packages/mcp-server/src/fabric/compliance.ts` depends on `@​substrate/audit`, `../redact.ts`, `./types.ts`, and `./status.ts`. `packages/mcp-server/src/fabric/gather.ts` depends on `./types.ts`, `./status.ts`, `./lag.ts`, and `./governance.ts`.
- `packages/mcp-server/src/fabric/consistency-live.ts` depends on store, plane, and ledger modules under `packages/mcp-server/src/`, including `../planes/databend.ts`, `../planes/qdrant.ts`, `../planes/iceberg.ts`, and `../ledger-period-archive.ts`, plus `./backfill.ts`, `./clock-skew.ts`, `./manifest.ts`, `./presence.ts`, and `./reconcile-rows.ts`.
- `packages/mcp-server/src/fabric/dlq.ts` depends on `@​nats-io/jetstream`, `../planes/nats.ts`, and `./subjects.ts`; `packages/mcp-server/src/fabric/consistency-tally.ts` depends on `@​substrate/observability` and `../dataplane-router.ts`; `packages/mcp-server/src/fabric/dragonfly-readiness.ts` depends on `../cache.ts`.

## Review notes

- In backfill changes, check the write-then-save-cursor ordering, the hash-based duplicate suppression, the cursor-repeat guard, and that dry runs reach neither `write` nor `saveCursor`; confirm each stop reason still maps to the port that failed.
- In compliance changes, check that new checks distinguish absent readings from passing ones and that evidence carries no fields beyond what the check constructs; `secretFreeReportCheck` as shown serialises only resources and suggestions.
- In `packages/mcp-server/src/fabric/dlq.ts` and `packages/mcp-server/src/fabric/fanout.ts`, check delivery-count and mode handling at boundaries: missing delivery counts, `shadow` versus `enforce` secondaries, and the bounded dedupe eviction, which can recount a retry after eviction.
- In `packages/mcp-server/src/fabric/gather.ts`, check that a failing or slow source degrades only its own row and that absent optional sources stay absent from the returned facts rather than becoming empty readings.
- In `packages/mcp-server/src/fabric/dragonfly-readiness.ts`, note the module-level eviction baseline and last gate verdict: probe order and test resets affect results.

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
- `scripts/expiry-dry-run.ts`
- `scripts/fabric-coverage-check.ts`
- `scripts/fabric-replay.ts`
- `scripts/residency-inventory.ts`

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
