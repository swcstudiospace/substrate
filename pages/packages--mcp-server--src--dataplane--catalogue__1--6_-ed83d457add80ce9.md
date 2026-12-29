<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (1/6)","sourcesHash":"9bac524179eb0f85209912bc12b1852be85311830566459d662810669cb8f185","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/dataplane/catalogue/collectors.ts","packages/mcp-server/src/dataplane/catalogue/core.ts","packages/mcp-server/src/dataplane/catalogue/corpus.ts","packages/mcp-server/src/dataplane/catalogue/events.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (1/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is a catalogue of typed feature specifications for the collectors, core, corpus, and events surfaces of the Continuum data plane.

## Interface

Each file in `packages/mcp-server/src/dataplane/catalogue` exports record types, an aggregate types mapping, and a feature list, and no functions or runtime logic appear in the given source.

- `packages/mcp-server/src/dataplane/catalogue/collectors.ts` exports eighteen collector record interfaces, including `CollectorRefusedEvent`, `CollectorCheckpoint`, `CollectorSourceLease`, and `CollectorBriefDelivery`, plus `CollectorsTypes` and `COLLECTORS_FEATURES`.
- `packages/mcp-server/src/dataplane/catalogue/core.ts` exports branded string types (`RunId`, `ActorId`, `IsoTime`, `Sha256`), entity and state-union types for controls, leases, questions, holds, reservations, seeds, breakers, deliveries, trains, windows, budgets, actions, and handoffs, plus `CoreTypes` and `CORE_FEATURES`.
- `packages/mcp-server/src/dataplane/catalogue/corpus.ts` exports thirty corpus record interfaces, including drift, extraction, deletion, refusal, rescan, gap, dispute, duplicate, sync, removal, regression, root, refresh, migration, and skipped-removal types, plus `CorpusTypes` and `CORPUS_FEATURES`.
- `packages/mcp-server/src/dataplane/catalogue/events.ts` exports twenty event record interfaces, including schema, watermark, gap, replay, dead-letter, policy, causality, upcaster, lag, view, and pattern types, plus `EventsTypes` and `EVENTS_FEATURES`.

What calls these exports is not shown in the given source; within it, each feature list is only checked with `satisfies readonly FeatureSpec<​...Types>[]`.

## Contracts

All exported interfaces use `readonly` fields, and nested state is expressed as discriminated unions or literal unions (for example `CollectorForwardedRow.change`, `CollectorSensitiveRecall.disposition`, and the `status`-tagged core state types), so variability is constrained at the type level.

`COLLECTORS_FEATURES`, `CORE_FEATURES`, `CORPUS_FEATURES`, and `EVENTS_FEATURES` are `as const` arrays of records with the same shape: `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`. Every listed feature has `status: "catalogued"`. The state machines, authorisation, degradation, and acceptance behaviour are string data inside these records; the given files contain no code that executes those transitions or enforces that behaviour at runtime.

## Connections

All four files import the `FeatureSpec` type from `packages/mcp-server/src/dataplane/catalogue/spec.ts`, whose definition is not shown. `packages/mcp-server/src/dataplane/catalogue/corpus.ts` also imports `SkipReason` from `@​substrate/corpus` and uses it as the `reason` type of `CorpusSkippedRemoval`.

Feature records name stores and derived locations as strings (for example `postgres:...`, `dragonfly:...`, `greptime:...`, and `nats:...`), and declare intra-catalogue dependencies in `dependsOn`: in collectors, `CF-COLLECTORS-02`, `CF-COLLECTORS-03`, and `CF-COLLECTORS-05` depend on `CF-COLLECTORS-04`, `CF-COLLECTORS-10` on `CF-COLLECTORS-09`, and `CF-COLLECTORS-12` on `CF-COLLECTORS-11`; in core, `CF-CORE-15` depends on `CF-CORE-01` and `CF-CORE-16` on `CF-CORE-02`; in corpus, `CF-CORPUS-05` depends on `CF-CORPUS-04` and `CF-CORPUS-15` on `CF-CORPUS-14`; in events, `CF-EVENTS-03` depends on `CF-EVENTS-02`, `CF-EVENTS-07` and `CF-EVENTS-09` on `CF-EVENTS-01`, and `CF-EVENTS-10` on `CF-EVENTS-06`. Other features list `dependsOn: []`.

## Review notes

When these files change, check that every name in a feature's `types` list exists in the corresponding aggregate types mapping (`CollectorsTypes`, `CoreTypes`, `CorpusTypes`, `EventsTypes`) and in the exported types, that every endpoint named in `transitions` appears in that feature's `states` list, and that `dependsOn` ids refer to features defined in the given source.

Check that new or altered record fields keep the `readonly` convention, that literal and discriminated unions stay exhaustive for the states the feature lists, and that nullable fields (such as `CollectorSessionLink.branch` and `CorpusRefusedDocument.servedSha256`) are not silently widened or narrowed. Check that `id`, `surface`, `phase`, `priority`, and `status` values follow the pattern of neighbouring entries, and treat edits to `authz`, `degradation`, and `acceptance` strings as specification changes, since no implementing code in the given source will fail when they drift from the types.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
- `packages/mcp-server/src/dataplane/features/collectors/capture.ts`
- `packages/mcp-server/src/dataplane/features/collectors/hosts.ts`
- `packages/mcp-server/src/dataplane/features/collectors/memory.ts`
- `packages/mcp-server/src/dataplane/features/collectors/sessions.ts`
- `packages/mcp-server/src/dataplane/features/collectors/transcripts.ts`
- `packages/mcp-server/src/dataplane/features/core/anchor.ts`
- `packages/mcp-server/src/dataplane/features/core/breaker.ts`
- `packages/mcp-server/src/dataplane/features/core/budget.ts`
- `packages/mcp-server/src/dataplane/features/core/control.ts`
- `packages/mcp-server/src/dataplane/features/core/delivery.ts`
- `packages/mcp-server/src/dataplane/features/core/hitl.ts`
- `packages/mcp-server/src/dataplane/features/core/lease.ts`
- `packages/mcp-server/src/dataplane/features/core/outbox.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/rollback.ts`
- `packages/mcp-server/src/dataplane/features/core/shared.ts`

## Files

- `packages/mcp-server/src/dataplane/catalogue/collectors.ts`
- `packages/mcp-server/src/dataplane/catalogue/core.ts`
- `packages/mcp-server/src/dataplane/catalogue/corpus.ts`
- `packages/mcp-server/src/dataplane/catalogue/events.ts`
