<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (1/3)","sourcesHash":"9e44106eea16802a2913f0ab885bfef3c0e0449acc9ef14305738c8ef6159126","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/fabric/backfill.ts","packages/mcp-server/src/fabric/clock-skew.ts","packages/mcp-server/src/fabric/compliance.ts","packages/mcp-server/src/fabric/consistency-events.ts","packages/mcp-server/src/fabric/consistency-live.ts","packages/mcp-server/src/fabric/consistency-tally.ts","packages/mcp-server/src/fabric/dlq.ts","packages/mcp-server/src/fabric/dragonfly-readiness.ts","packages/mcp-server/src/fabric/envelope-consumer.ts","packages/mcp-server/src/fabric/episodic.ts","packages/mcp-server/src/fabric/fanout.ts","packages/mcp-server/src/fabric/fixtures.ts","packages/mcp-server/src/fabric/gather.ts"]} -->
# packages/mcp-server/src/fabric (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/fabric` gathers fabric health facts, derives compliance and status reports from them, and implements consistency checks, backfill, dead-letter handling, and related plane probes.

Interface

- `packages/mcp-server/src/fabric/gather.ts` exports `within`, `gatherOutboxRow`, `gatherArchiveRow`, `gatherLagRows`, and `gatherFabricFacts`, which fold deadline-bound source reads into `FabricFacts`.
- `packages/mcp-server/src/fabric/compliance.ts` exports `buildFabricCompliance`, producing `PASS`/`FAIL`/`NOT_APPLICABLE` checks and counts from facts, status, and suggestions.
- `packages/mcp-server/src/fabric/backfill.ts` exports `BACKFILL_PLANES`, batch and row limits, `BackfillPorts`, `BackfillReport`, and `runBackfill`; `packages/mcp-server/src/fabric/consistency-live.ts` provides Databend, Qdrant, and Iceberg implementations of those ports.
- `packages/mcp-server/src/fabric/clock-skew.ts` exports `clockState`, `stampState`, and `classifyRows`; `packages/mcp-server/src/fabric/consistency-tally.ts` exports `ConsistencyTally`.
- `packages/mcp-server/src/fabric/consistency-live.ts` also exports manifest readers, `readManifests`, `planeClocks`, `planeReaders`, presence probes, `paritySample`, and `forgottenEntries`; `packages/mcp-server/src/fabric/consistency-events.ts` exports `consistencyEvent`, `storeConsistencyEvents`, and `publishConsistencyEvents`.
- `packages/mcp-server/src/fabric/dlq.ts` exports `fabricConsumerConfig`, `dlqSubjectFor`, `resolveMaxDeliver`, and `handleDelivery`; `packages/mcp-server/src/fabric/envelope-consumer.ts` exports `EnvelopeConsumer`, which uses `handleDelivery` to validate subjects against a registry.
- `packages/mcp-server/src/fabric/fanout.ts` exports `FanOutPublisher`, whose `publish` records per-plane verdicts and shadow comparisons.
- `packages/mcp-server/src/fabric/dragonfly-readiness.ts` exports readiness probes, gate-verdict accessors, `counterInvariant`, and `counterGateRefusal`; `packages/mcp-server/src/fabric/episodic.ts` exports episodic payload parsing, supersession linking, and session/graph filters; `packages/mcp-server/src/fabric/fixtures.ts` exports test fact and readiness builders.

Contracts

- `runBackfill` validates `batch` and `maxRows` as safe integers in range and throws `RangeError` otherwise. In dry-run mode it calls neither `write` nor `saveCursor`; in apply mode it writes fresh rows before saving the page cursor. It deduplicates by content hash against both the plane and a run-local `seen` set, stops on an empty page, repeated cursor, or port failure, and reports the stop reason in `BackfillReport`.
- `clockState` and `stampState` return `unknown` for null or non-finite readings. `clockState` flags absolute skew above the threshold; `stampState` flags only future stamps above the threshold.
- `buildFabricCompliance` returns `NOT_APPLICABLE` for several absent or unconfigured readings rather than `PASS`, and counts every emitted check by status.
- `handleDelivery` acks successful handlers, naks retryable handler failures with backoff, dead-letters decode failures without retry, and naks instead of terminating when the dead-letter publish does not unambiguously land. Deliveries already on a `fabric.dlq.*` subject are terminated rather than dead-lettered again.
- `FanOutPublisher` rejects empty plane lists, duplicate names, an `off` primary, and invalid tracking limits. It throws when an enforce plane fails or when neither the primary nor an enforce secondary accepted a publish; shadow failures are counted and reported through the callback path shown.
- `gatherFabricFacts` isolates each source read under a deadline and converts timeouts or throws into per-source degraded facts rather than rejecting the whole gather.

Connections

- `packages/mcp-server/src/fabric/compliance.ts` depends on `@​substrate/audit`, `../redact.ts`, `./types.ts`, and `./status.ts`.
- `packages/mcp-server/src/fabric/consistency-live.ts` depends on corpus, embedding, event, index, ledger, memory-forget, plane, recall, service, vector, and lakehouse modules outside this directory, plus `./backfill.ts`, `./clock-skew.ts`, `./manifest.ts`, `./presence.ts`, and `./reconcile-rows.ts`.
- `packages/mcp-server/src/fabric/dlq.ts` depends on `@​nats-io/jetstream`, `../planes/nats.ts`, and `./subjects.ts`; `packages/mcp-server/src/fabric/envelope-consumer.ts` depends on the NATS plane, redaction, `./dlq.ts`, and `./subjects.ts`.
- `packages/mcp-server/src/fabric/gather.ts` depends on `./types.ts`, `./status.ts`, `./lag.ts`, and `./governance.ts`; `packages/mcp-server/src/fabric/fixtures.ts` depends on `@​substrate/corpus` and `./types.ts`.

Review notes

- Check that any new backfill plane supplies `page`, `existing`, `write`, `loadCursor`, and `saveCursor` with cursor advancement that cannot repeat the same non-null cursor indefinitely.
- Check that compliance evidence still contains only names, enums, counts, and resource identifiers, and that new absent readings map to `NOT_APPLICABLE` where the surrounding checks do so.
- Check that changes to `handleDelivery` preserve the distinction between retryable handler errors and non-retryable decode errors, and that publish-result handling stays fail-closed.
- Check that new gather sources are individually deadline-bound and cannot make `gatherFabricFacts` reject for one plane’s failure.
- Check that Dragonfly readiness changes preserve the module-level eviction baseline and recorded gate verdict behaviour, or explicitly update tests that reset those seams.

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
- `packages/mcp-server/src/fabric/fanout.ts`
- `packages/mcp-server/src/fabric/fixtures.ts`
- `packages/mcp-server/src/fabric/gather.ts`
