<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (1/3)","sourcesHash":"51fdd9f32fe2bbe6b291eb2dcafe05665ff0439944be5ddec197b6a0810b4ec9","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/fabric/backfill.ts","packages/mcp-server/src/fabric/clock-skew.ts","packages/mcp-server/src/fabric/compliance.ts","packages/mcp-server/src/fabric/consistency-events.ts","packages/mcp-server/src/fabric/consistency-live.ts","packages/mcp-server/src/fabric/consistency-tally.ts","packages/mcp-server/src/fabric/dlq.ts","packages/mcp-server/src/fabric/dragonfly-readiness.ts","packages/mcp-server/src/fabric/envelope-consumer.ts","packages/mcp-server/src/fabric/episodic.ts","packages/mcp-server/src/fabric/fanout.ts","packages/mcp-server/src/fabric/fixtures.ts","packages/mcp-server/src/fabric/gather.ts"]} -->
# packages/mcp-server/src/fabric (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase gathers fabric health into pure compliance and consistency judgements, and provides bounded backfill, delivery, fan-out, and episodic-memory helpers over derived data planes.

## Interface

- `packages/mcp-server/src/fabric/backfill.ts`: exports `BACKFILL_PLANES`, `BackfillPlane`, `BACKFILL_DEFAULT_BATCH`, `BACKFILL_DEFAULT_MAX_ROWS`, `BACKFILL_MAX_ROWS`, `BackfillItem`, `BackfillPorts`, `BackfillRange`, `BackfillStop`, `BackfillReport`, `BackfillOptions`, and `runBackfill`; no caller is shown in the given sources.
- `packages/mcp-server/src/fabric/clock-skew.ts`: exports `CLOCK_SKEW_THRESHOLD_MS`, `ClockState`, `clockState`, `stampState`, and `classifyRows`; `clockState` is called by `planeClocks` in `packages/mcp-server/src/fabric/consistency-live.ts`.
- `packages/mcp-server/src/fabric/compliance.ts`: exports `buildFabricCompliance`, which assembles named `FabricCheck` results and status counts from `FabricFacts`, `FabricStatus`, and suggestions.
- `packages/mcp-server/src/fabric/consistency-events.ts`: exports `CONSISTENCY_ACTION`, `CONSISTENCY_EVENTS_ENV`, `CONSISTENCY_EVENT_KEYS_MAX`, `ConsistencyFinding`, `ConsistencyEvent`, `consistencyEvent`, `consistencyEventsOn`, `storeConsistencyEvents`, and `publishConsistencyEvents`.
- `packages/mcp-server/src/fabric/consistency-live.ts`: exports `MANIFEST_MAX_ROWS`, `timescaleManifest`, `databendManifest`, `icebergManifest`, `ManifestStores`, `readManifests`, `PlaneClock`, `planeClocks`, `planeReaders`, `EntryItem`, `qdrantEntryProbe`, `databendEntryProbe`, `hindsightEntryProbe`, `lightragDocumentProbe`, `fixedProbe`, `andaEntryProbe`, `forgetProbes`, `paritySample`, `forgottenEntries`, `databendBackfill`, `qdrantBackfill`, and `icebergBackfill`.
- `packages/mcp-server/src/fabric/consistency-tally.ts`: exports `ConsistencyTally` with `observeRows`, `observeLag`, and `counts`.
- `packages/mcp-server/src/fabric/dlq.ts`: exports `DLQ_SUBJECT_PREFIX`, `DEFAULT_MAX_DELIVER`, `DEFAULT_BACKOFF_MS`, `DEFAULT_ACK_WAIT_MS`, `DlqReason`, `DeadLetterEnvelope`, `DeliveryOutcome`, `DlqPublish`, `HandleDeliveryOptions`, `resolveMaxDeliver`, `fabricConsumerConfig`, `dlqSubjectFor`, and `handleDelivery`; the latter two factories are called by `packages/mcp-server/src/fabric/envelope-consumer.ts`.
- `packages/mcp-server/src/fabric/dragonfly-readiness.ts`: exports readiness constants, dependency/config types, baseline and gate-verdict test seams, `dragonflyGateVerdict`, `probeDragonflyReadiness`, `makeDragonflyProbe`, `CounterInvariant`, `counterInvariant`, `counterGateRefusal`, and `readInfoMemory`.
- `packages/mcp-server/src/fabric/envelope-consumer.ts`: exports `ENVELOPE_CONSUMER`, `EnvelopeConsumerOptions`, and `EnvelopeConsumer` with `start`, `stop`, and `drain`.
- `packages/mcp-server/src/fabric/episodic.ts`: exports episodic record types, summary/provenance caps, `episodicPayload`, `parseEpisodicEvent`, `parseEpisodicEvents`, `supersessionChain`, `episodesForSession`, `episodesForGraph`, `EpisodicSession`, and `episodicIndex`.
- `packages/mcp-server/src/fabric/fanout.ts`: exports `FanOutPlane`, `PlaneVerdicts`, `DEFAULT_MAX_TRACKED_MESSAGES`, `ShadowComparison`, and `FanOutPublisher` with `publish`, `verdictsFor`, `snapshot`, `compare`, `trackedMsgIds`, and `resetComparison`.
- `packages/mcp-server/src/fabric/fixtures.ts`: exports test fact/readiness builders including `CHECKED_AT`, `READINESS_CHECKED_AT`, readiness variants, `readyService`, `absentService`, `healthyServices`, `healthyFacts`, and `unconfiguredFacts`.
- `packages/mcp-server/src/fabric/gather.ts`: exports deadline constants, `Read`, `within`, `gatherOutboxRow`, `gatherArchiveRow`, `gatherLagRows`, and `gatherFabricFacts`.

## Contracts

- `runBackfill` validates `batch` and `maxRows` as safe integers in range and throws `RangeError` otherwise. In dry-run mode it does not call `write` or `saveCursor`; in apply mode it writes fresh items before saving a non-null page cursor. Empty pages or a null cursor produce `exhausted`; page failure or a repeated cursor produces `source-failed`; `existing` or `write` failure produces `plane-failed`; cursor load/save failure produces `cursor-failed`; reaching `maxRows` produces `row-cap`. Hashes held by the plane or already seen in the run are counted as duplicates.
- `clockState` returns `unknown` for null or non-finite readings, otherwise `degraded-skew` when absolute difference exceeds the threshold. `stampState` returns `degraded-skew` only when a stamp is later than observation by more than the threshold. `classifyRows` propagates a degraded plane clock to every row.
- `buildFabricCompliance` counts `PASS`, `FAIL`, and `NOT_APPLICABLE` checks; missing, disabled, unread, or unconfigured inputs produce `NOT_APPLICABLE` in the individual check functions shown, while direct endpoints, stale readings, threshold breaches, mismatches, and non-fail-open audit modes produce `FAIL` where those branches exist.
- `consistencyEvent` copies the finding and truncates `ids` and `hashes` with `slice` to `CONSISTENCY_EVENT_KEYS_MAX`. `storeConsistencyEvents` continues after individual store failures and returns their count; `publishConsistencyEvents` formats text-mode lines and reports ledger failures on `stderr`.
- `handleDelivery` parses JSON, acks successful handlers, naks handler failures before the delivery limit, dead-letters decode failures and final failures, terminates deliveries already on a dead-letter subject without publishing another, and naks instead when the dead-letter publish does not satisfy its landing check. Invalid delivery counts are treated as the maximum.
- `FanOutPublisher` rejects empty plane lists, duplicate names, an `off` primary, and invalid tracking caps. Its `publish` counts attempts per plane, throws for non-shadow primary failure or enforce-secondary failure, records shadow failures through the callback, and throws after a shadow-primary failure when no enforce secondary accepted.
- `probeDragonflyReadiness` returns `unconfigured`, `unavailable`, `degraded`, or `ok` verdicts from configuration, ping, INFO fields, and an optional write round-trip; it records each verdict as the gate verdict. `counterGateRefusal` returns a refusal only for `enforce`, counters on cache, and an invariant other than `proven`.
- Episodic parsing requires `episodic: true`, non-empty episode/outcome/summary/provenance text, and non-null session and graph ids. `episodicPayload` slices summary and provenance to the exported caps; `supersessionChain` lets the first linker for a predecessor win.
- `within` converts work that exceeds its deadline to `timeout` and thrown work to `failed`; `gatherLagRows`, `gatherOutboxRow`, and `gatherArchiveRow` map those outcomes per source rather than stopping sibling rows.

## Connections

`packages/mcp-server/src/fabric/compliance.ts` depends on `@​substrate/audit`, `../redact.ts`, `./types.ts`, and `./status.ts`. `packages/mcp-server/src/fabric/consistency-live.ts` depends on ledger, corpus, embedding, event, plane, memory, vector, and archive modules under `packages/mcp-server/src/`, plus the shown `backfill.ts`, `clock-skew.ts`, `manifest.ts`, `presence.ts`, and `reconcile-rows.ts`. `packages/mcp-server/src/fabric/dlq.ts` depends on `node:crypto`, `@​nats-io/jetstream`, `../planes/nats.ts`, and `./subjects.ts`; `packages/mcp-server/src/fabric/envelope-consumer.ts` depends on `@​nats-io/jetstream`, `../planes/nats.ts`, `../redact.ts`, `./dlq.ts`, and `./subjects.ts`. `packages/mcp-server/src/fabric/gather.ts` depends on `./types.ts`, `./status.ts`, `./lag.ts`, and `./governance.ts`; `packages/mcp-server/src/fabric/fixtures.ts` depends on `@​substrate/corpus` and `./types.ts`.

## Review notes

Check cursor advancement against write ordering and duplicate accounting in `packages/mcp-server/src/fabric/backfill.ts`, especially repeated cursors, partial `write` counts, and dry-run repeats. Check threshold boundaries and null/non-finite handling in `packages/mcp-server/src/fabric/clock-skew.ts` and `packages/mcp-server/src/fabric/consistency-tally.ts`. In compliance and gather changes, verify each absent or failed source still maps to the intended check status and does not shift other resources. In delivery and fan-out changes, verify ack, nak, terminate, dedupe, enforce, shadow, and bounded-tracking paths for retried and one-sided messages.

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
