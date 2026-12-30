<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (1/6)","sourcesHash":"949e897600430bb72cbad096dd53246f71d3bc04675230ab497b0f9aec2b12e0","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/catalogue/audit.ts","packages/mcp-server/src/dataplane/catalogue/collectors.ts","packages/mcp-server/src/dataplane/catalogue/core.ts","packages/mcp-server/src/dataplane/catalogue/corpus.ts","packages/mcp-server/src/dataplane/catalogue/events.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (1/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines declarative feature specifications for the Continuum data plane catalogue and one executable function that audits status claims against recorded implementation and evidence.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/audit.ts` exports `Evidence`, `CATALOGUE_EVIDENCE`, and `auditStatus(features, implemented, evidence = CATALOGUE_EVIDENCE)`. No caller is shown in the given source; `CATALOGUE_EVIDENCE` is currently an empty readonly array.
- `packages/mcp-server/src/dataplane/catalogue/collectors.ts` exports 18 `Collector*` readonly interfaces, the `CollectorsTypes` name-to-type map, and `COLLECTORS_FEATURES` with entries `CF-COLLECTORS-01` to `CF-COLLECTORS-17`.
- `packages/mcp-server/src/dataplane/catalogue/core.ts` exports branded string types including `RunId`, `ActorId`, `IsoTime`, and `Sha256`, state and record types for 16 features, the `CoreTypes` map, and `CORE_FEATURES` with entries `CF-CORE-01` to `CF-CORE-16`.
- `packages/mcp-server/src/dataplane/catalogue/corpus.ts` exports 30 `Corpus*` readonly interfaces, the `CorpusTypes` map, and `CORPUS_FEATURES` with entries `CF-CORPUS-01` to `CF-CORPUS-17`.
- `packages/mcp-server/src/dataplane/catalogue/events.ts` exports 20 `Event*` readonly interfaces, the `EventsTypes` map, and `EVENTS_FEATURES` with entries `CF-EVENTS-01` to `CF-EVENTS-10`.

## Contracts

`auditStatus` in `packages/mcp-server/src/dataplane/catalogue/audit.ts` is the only executable logic shown. It builds a `proved` set from evidence entries whose `test` or `proof` is non-empty after trimming, keyed by `feature`. For each feature it ignores statuses other than `built` and `verified`; it emits `` `${id}: ${status} without code` `` when `id` is absent from `implemented`, and `` `${id}: verified without a test or proof` `` when a `verified` feature is absent from `proved`. It can emit both lines for one feature and returns an empty array when neither condition occurs.

The four feature arrays are data, not implementations shown here. Each entry declares fields including `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`; some core and events entries also declare `when`. All shown entries have `status: "built"`. Each array is declared `as const satisfies readonly FeatureSpec<​...Types>[]`, tying its `types` names to the corresponding exported type map at compile time. Record fields are predominantly `readonly`, and core state types in `packages/mcp-server/src/dataplane/catalogue/core.ts` are discriminated unions on `status`.

## Connections

All five files import `FeatureSpec` from `./spec.ts`, whose definition is not in the given source. `packages/mcp-server/src/dataplane/catalogue/corpus.ts` also imports `SkipReason` from `@​substrate/corpus`, used as `CorpusSkippedRemoval.reason`.

Declared `dependsOn` links include: in `packages/mcp-server/src/dataplane/catalogue/collectors.ts`, `CF-COLLECTORS-02`, `-03`, and `-05` on `CF-COLLECTORS-04`, `-10` on `-09`, and `-12` on `-11`; in `packages/mcp-server/src/dataplane/catalogue/core.ts`, `CF-CORE-15` on `CF-CORE-01` and `CF-CORE-16` on `CF-CORE-02`; in `packages/mcp-server/src/dataplane/catalogue/corpus.ts`, `CF-CORPUS-05` on `CF-CORPUS-04` and `CF-CORPUS-15` on `CF-CORPUS-14`; in `packages/mcp-server/src/dataplane/catalogue/events.ts`, `CF-EVENTS-03` on `CF-EVENTS-02`, `-07` and `-09` on `CF-EVENTS-01`, and `-10` on `CF-EVENTS-06`. Entries also name external stores and derived locations as strings, for example `postgres:...`, `dragonfly:...`, `nats:...`, and `greptime:...`; whether those exist is not shown here.

## Review notes

When changing a `status` to `built` or `verified`, check `auditStatus` still passes with the real `implemented` set, and for `verified` add an `Evidence` entry with a non-blank `test` or `proof`; an entry with neither, or with only whitespace, does not count. When adding or renaming a type, update both the interface and the corresponding `*Types` map and the entry's `types` list. When editing `states` or a state union, check the `transitions` strings still match those names. When adding a feature, check `id` uniqueness within its surface, that every `dependsOn` id exists, and that `store`, `derived`, and `events` names follow the conventions of neighbouring entries. Treat `problem`, `authz`, `degradation`, and `acceptance` as specification text in data: the given source shows no code enforcing them.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/tools.ts`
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

## Files

- `packages/mcp-server/src/dataplane/catalogue/audit.ts`
- `packages/mcp-server/src/dataplane/catalogue/collectors.ts`
- `packages/mcp-server/src/dataplane/catalogue/core.ts`
- `packages/mcp-server/src/dataplane/catalogue/corpus.ts`
- `packages/mcp-server/src/dataplane/catalogue/events.ts`
