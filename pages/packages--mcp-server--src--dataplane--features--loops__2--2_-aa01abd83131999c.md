<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/loops (2/2)","sourcesHash":"72c267e3a680f340c2207b9b27667e3a65db21a648bdd6b714744c20926e7b6d","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/loops/shared.ts","packages/mcp-server/src/dataplane/features/loops/writeback.ts"]} -->
# packages/mcp-server/src/dataplane/features/loops (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides shared helpers for the loops features and the writeback obligation that requires a lesson after rework before a merge.

### Interface

In `packages/mcp-server/src/dataplane/features/loops/shared.ts`:

* Validation schemas: `GraphId`, `NodeId`, `Repo`, `RepoInput`, `Reason`, `SurfaceName`, and `None`.
* Constants and predicates: `FOLD_MAX`, `TAKES`, `isExecutionEntry`, `isRework`, `isLandedState`, `isDroppedState`, and `isLiveHolder`.
* Event and ledger helpers: `sha`, `isoNow`, `later`, `actionOf`, `textOf`, `ledgerAll`, `moveOf`, `movesOf`, `graphOf`, and `graphRefusal`. `movesOf` is called by the writeback feature; `ledgerAll` and `moveOf` are used by both files shown.
* Record iteration: `eachRecord` and `recordsOf`, both used by `packages/mcp-server/src/dataplane/features/loops/writeback.ts`.
* Gate types and construction: `ClaimRequest`, `GateMode`, `GateVerdict`, and `gateVerdict`. No caller is shown in the provided files.
* The `Move` interface exposes transition event ID, timestamp, key, node, source and destination states, sequence, writer, surface, and session ID.

In `packages/mcp-server/src/dataplane/features/loops/writeback.ts`:

* `WRITEBACK` (`"CF-LOOPS-17"`), `LESSON_ACTION` (`"loop.lesson"`), `DUE_S` (`86_400`), `ObligationData`, and `writebackModule`.
* `writebackModule` defines server creation of obligations, `written`/`overdue`/`waive` actions, an `overdue` query, an event observer, and a sweep running every 60 seconds.

### Contracts

* `GraphId` allows at most 128 characters matching `^[A-Za-z0-9][A-Za-z0-9._:-]*$`; `NodeId` allows at most 200 with `/` also permitted. `Repo` requires an `owner/name` shape and at most 140 characters. `RepoInput` defaults a missing value to `null`. `Reason` is trimmed and must contain 1–500 characters. `None` is a strict empty object.
* `ledgerAll` collects every event yielded by `walkLedger` using `FOLD_MAX` (`1_000_000`) as its limit argument.
* `movesOf` reads `loop.transition` events for one graph, discards events without a parsed transition, retains one `Move` per transition key, and sorts by numeric `seq`, then lexicographically by `ts`. When several events share a key, the last one iterated replaces earlier entries.
* `graphRefusal` returns a refusal string when the graph is absent. Otherwise, it compares graph and supplied repositories case-insensitively, treating two missing repositories as equal.
* `isLiveHolder` requires the node to exist, match both surface and session, have a non-null lease, and have an expiry later than the injected current time.
* `eachRecord` invokes the callback independently for each record. Failures are counted; after the walk, any failure causes one thrown `Error` containing the feature ID, failure count, and string form of the first failure.
* `gateVerdict` returns a `refusal` only in `enforce` mode; both other modes produce an `advisory` with `would_refuse: true`.

For writeback:

* `open` does nothing unless the identified move reaches `PHASE_MERGED` and an earlier move for the same node is a review-to-executing rework. It stores at most 20 textual rework causes.
* Creation is server-role, derives its key from graph, node, and merged event, and sets `dueAt` 86,400 seconds after creation.
* `written` requires a `loop.lesson` event for the same graph and node whose `writerOf` equals the obligation surface. It performs the lesson lookup separately in its guard and data update.
* `overdue` is server-role, only from `owed`, and is blocked before `dueAt` or when a matching lesson already exists.
* `waive` is surface-role from `owed` or `overdue`; its guard permits an operator or a surface different from the obligation surface and blocks the obligation’s own surface.

### Connections

`packages/mcp-server/src/dataplane/features/loops/shared.ts` depends on Node `crypto`, Zod, `transitionFromPayload` from `../../../gpc/machine.ts`, substrate types from `../../../types.ts`, and engine helpers including `walkLedger`, `walkRecords`, and `writerOf`.

`packages/mcp-server/src/dataplane/features/loops/writeback.ts` depends on the shared helpers above, `LoopWritebackObligation` from `../../catalogue/loops.ts`, and engine constructors `feature`, `creation`, `action`, and `query`. Runtime access goes through `context.deps` for time, ledger, and substrate graph reads, and through `context.features` for creating and acting on obligations.

### Review notes

* Check any change to ledger ordering: `movesOf` deduplication depends on iteration order, while its final presentation depends on `seq` and then `ts`.
* Check duplicate or concurrent writeback processing: `open` can be reached from both observation and the sweep, `follow` attempts `written` before `overdue`, and matching lesson events trigger `written` attempts for open obligations.
* Verify the waive guard carefully; its allowed case is an operator or a different surface, not the obligation’s own surface.
* Check the overdue query’s filtering: records are fetched by state and then filtered in memory by surface and repository.
* Review changes to `eachRecord` failure handling, validator patterns, live-holder lease comparison, and gate-mode mapping, since callers outside the provided files are not shown.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/loops/shared.ts`
- `packages/mcp-server/src/dataplane/features/loops/writeback.ts`
