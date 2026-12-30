<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (1/6)","sourcesHash":"8ae773205c4738d38b1ee91ed90f6941b24a57eb96bba041a9079b921e981617","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/dataplane/catalogue/audit.ts","packages/mcp-server/src/dataplane/catalogue/collectors.ts","packages/mcp-server/src/dataplane/catalogue/core.ts","packages/mcp-server/src/dataplane/catalogue/corpus.ts","packages/mcp-server/src/dataplane/catalogue/events.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (1/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

The catalogue in these files defines typed feature specifications and supporting domain types for the data plane, plus one executable status audit.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/audit.ts` exports `Evidence`, `CATALOGUE_EVIDENCE`, and `auditStatus(features, implemented, evidence?)`. No caller is shown in the provided sources; the default for `evidence` is `CATALOGUE_EVIDENCE`.
- `packages/mcp-server/src/dataplane/catalogue/collectors.ts` exports 18 collector payload interfaces (e.g. `CollectorRefusedEvent`, `CollectorCheckpoint`, `CollectorSourceLease`, `CollectorTranscriptCopy`, `CollectorFormatDrift`), the `CollectorsTypes` name-to-type map, and `COLLECTORS_FEATURES`.
- `packages/mcp-server/src/dataplane/catalogue/core.ts` exports branded primitives `RunId`, `ActorId`, `IsoTime`, `Sha256` via `Brand<​T, B>`, plus entity, state-union and ID types for phase control, run leases, questions, rollback, anchors, roadmap reservations, record drift, seeds, breakers, fabric delivery, pin bumps, merge trains, live windows, budgets, board actions and handoffs, the `CoreTypes` map, and `CORE_FEATURES`.
- `packages/mcp-server/src/dataplane/catalogue/corpus.ts` exports 29 corpus interfaces including `CorpusDriftFinding`, `CorpusDeleteDebt`, `CorpusRefusedDocument`, `CorpusRescan`, `CorpusRepoSync`, `CorpusRefreshJob` and `CorpusSkippedRemoval`, the `CorpusTypes` map, and `CORPUS_FEATURES`.
- `packages/mcp-server/src/dataplane/catalogue/events.ts` exports 20 event interfaces including `EventSchema`, `EventWatermark`, `EventGap`, `EventDeadLetter`, `EventCausality`, `EventViewGrant` and `EventTriggerState`, the `EventsTypes` map, and `EVENTS_FEATURES`.

## Contracts

`auditStatus` is the only function shown. It returns one string per problem, using `flatMap` over the input features, and returns no problem for statuses other than `"built"` or `"verified"`. A `built` or `verified` feature whose `id` is absent from `implemented` produces `${id}: ${status} without code`. A `verified` feature additionally produces `${id}: verified without a test or proof` unless some `Evidence` for that feature has a `test` or `proof` that is non-empty after `trim()`. `CATALOGUE_EVIDENCE` is `[]`, so with the default argument no `verified` entry passes.

The remaining exports are type declarations and `as const` literals declared with `satisfies readonly FeatureSpec<​...>`, so conformance in the shown code is a compile-time check against `FeatureSpec` and each `*Types` map, not runtime validation. Each feature literal carries `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority` and `status`. Every feature shown has `status: "built"` and `idempotencyKey: "[redacted]"`. State unions in `packages/mcp-server/src/dataplane/catalogue/core.ts` are discriminated by a `status` field; most payload interfaces are `readonly`.

## Connections

All five files import `FeatureSpec` from `./spec.ts`, whose definition is not shown. `packages/mcp-server/src/dataplane/catalogue/corpus.ts` also imports `SkipReason` from `@​substrate/corpus`, used as `CorpusSkippedRemoval.reason`. Inter-feature links appear only as `dependsOn` string IDs, e.g. `CF-COLLECTORS-02/03/05` on `CF-COLLECTORS-04`, `CF-CORPUS-05` on `CF-CORPUS-04`, `CF-CORPUS-15` on `CF-CORPUS-14`, `CF-EVENTS-03` on `CF-EVENTS-02`, and `CF-CORE-15/16` on `CF-CORE-01/02`. `store` and `derived` values are string literals naming external stores such as `postgres:...`, `dragonfly:...`, `nats:FABRIC`, `greptime:...` and `spacetimedb:...`; no store access code is shown.

## Review notes

Check that any status change to `"verified"` adds a matching `Evidence` entry with a non-blank `test` or `proof`, and that `"built"` IDs are present in the `implemented` set supplied by the unseen caller. Check that `types` names in each feature match keys of the corresponding `*Types` map and the exported interfaces. Check new `dependsOn` IDs resolve to existing feature IDs, and that `states` strings match the literal transitions and, in `packages/mcp-server/src/dataplane/catalogue/core.ts`, the discriminated-union `status` values. Treat `authz`, `degradation` and `acceptance` as specification text in the data; no enforcement code for them is shown in these files.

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

- `packages/mcp-server/src/dataplane/catalogue/audit.ts`
- `packages/mcp-server/src/dataplane/catalogue/collectors.ts`
- `packages/mcp-server/src/dataplane/catalogue/core.ts`
- `packages/mcp-server/src/dataplane/catalogue/corpus.ts`
- `packages/mcp-server/src/dataplane/catalogue/events.ts`
