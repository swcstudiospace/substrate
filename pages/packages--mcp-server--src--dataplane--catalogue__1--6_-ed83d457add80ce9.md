<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (1/6)","sourcesHash":"a1c5eceb74c5d101e4184fecb8bfd9add963acf64778b1f1211bf05c89aad53b","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/catalogue/audit.ts","packages/mcp-server/src/dataplane/catalogue/collectors.ts","packages/mcp-server/src/dataplane/catalogue/core.ts","packages/mcp-server/src/dataplane/catalogue/corpus.ts","packages/mcp-server/src/dataplane/catalogue/events.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (1/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines data-plane catalogue feature specifications as typed constants and provides a function to audit whether claimed statuses are backed by implementation and evidence.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/audit.ts` exports `Evidence`, `CATALOGUE_EVIDENCE`, and `auditStatus(features, implemented, evidence?)`. No call sites are shown in the given sources.
- `packages/mcp-server/src/dataplane/catalogue/collectors.ts` exports 18 collector payload interfaces, the `CollectorsTypes` mapping, and `COLLECTORS_FEATURES` with entries `CF-COLLECTORS-01` to `CF-COLLECTORS-17`.
- `packages/mcp-server/src/dataplane/catalogue/core.ts` exports branded string types (`RunId`, `ActorId`, `IsoTime`, `Sha256`), state and record types for 16 features, the `CoreTypes` mapping, and `CORE_FEATURES` (`CF-CORE-01` to `CF-CORE-16`).
- `packages/mcp-server/src/dataplane/catalogue/corpus.ts` exports 30 corpus payload interfaces, the `CorpusTypes` mapping, and `CORPUS_FEATURES` (`CF-CORPUS-01` to `CF-CORPUS-17`).
- `packages/mcp-server/src/dataplane/catalogue/events.ts` exports 20 event payload interfaces, the `EventsTypes` mapping, and `EVENTS_FEATURES` (`CF-EVENTS-01` to `CF-EVENTS-10`).

Each feature entry carries `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status` fields as data.

## Contracts

- In `packages/mcp-server/src/dataplane/catalogue/audit.ts`, `auditStatus` returns one string per problem and an empty array otherwise. It ignores statuses other than `built` and `verified`, reports `built` or `verified` ids absent from the caller-supplied `implemented` set, and reports `verified` ids with no evidence entry whose `test` or `proof` is non-blank after trimming.
- `CATALOGUE_EVIDENCE` is an empty readonly array and is the default `evidence` argument, so a `verified` entry fails that audit unless the caller passes other evidence.
- The four feature files contain no functions. Their `states`, `transitions`, `store`, `authz`, `degradation`, and `acceptance` values are string data in constants; no runtime behaviour for them is shown in these files.
- Every feature entry in the given sources has `status: "built"`; none has `status: "verified"`.
- Feature arrays are declared `as const satisfies readonly FeatureSpec<​...Types>[]`, tying each entry's `types` names to the corresponding exported type mapping at type-check time. Payload interfaces and branded types are `readonly` at the type level only.

## Connections

- All five files import the `FeatureSpec` type from `packages/mcp-server/src/dataplane/catalogue/spec.ts`; the definition of that file is not in the given source, so its constraints are not described here.
- `packages/mcp-server/src/dataplane/catalogue/corpus.ts` also imports `SkipReason` from `@​substrate/corpus`, used by `CorpusSkippedRemoval.reason`.
- `dependsOn` fields reference other catalogue ids as data, for example `CF-COLLECTORS-02`, `CF-COLLECTORS-03`, and `CF-COLLECTORS-05` on `CF-COLLECTORS-04`; `CF-CORE-15` on `CF-CORE-01`; `CF-CORPUS-05` on `CF-CORPUS-04`; and `CF-EVENTS-03` on `CF-EVENTS-02`.

## Review notes

- When raising a status to `verified`, check that an `Evidence` entry with a non-blank `test` or `proof` exists for that id and that the id is present in the `implemented` set passed to `auditStatus`; whitespace-only evidence does not count.
- When adding or renaming a payload type, check that the interface, the `...Types` mapping entry, and the feature's `types` list are updated together in the same file.
- When editing `states` or `transitions`, check both stay consistent, since in the shown code they are independent string arrays.
- When changing an `id` or adding a `dependsOn` entry, check every referencing entry across the four feature files, and re-check `status` values against `implemented` membership rather than the entry text alone.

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
