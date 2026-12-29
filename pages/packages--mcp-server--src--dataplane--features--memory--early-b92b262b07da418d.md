<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/memory/early","sourcesHash":"46b19442cb5e9e3bc933d764ca7614083149474c57fc97d0a70ad8f50503ae0b","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/memory/early/consolidation.ts","packages/mcp-server/src/dataplane/features/memory/early/filter.ts","packages/mcp-server/src/dataplane/features/memory/early/forget.ts","packages/mcp-server/src/dataplane/features/memory/early/hierarchy.ts","packages/mcp-server/src/dataplane/features/memory/early/index.ts","packages/mcp-server/src/dataplane/features/memory/early/lineage.ts","packages/mcp-server/src/dataplane/features/memory/early/promotion.ts","packages/mcp-server/src/dataplane/features/memory/early/ranking.ts","packages/mcp-server/src/dataplane/features/memory/early/recall.ts","packages/mcp-server/src/dataplane/features/memory/early/secret-rewrite.ts","packages/mcp-server/src/dataplane/features/memory/early/shared.ts","packages/mcp-server/src/dataplane/features/memory/early/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/memory/early

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the early memory features CF-MEMORY-01 to CF-MEMORY-14 for `packages/mcp-server/src/dataplane/features/memory/early`, covering bank hierarchy, promotion, recall, delivery, forgetting, and consolidation.

## Interface

`packages/mcp-server/src/dataplane/features/memory/early/index.ts` exports `createEarlyMemoryModules(options)` and the prebuilt `EARLY_MODULES`; it constructs one `Plane` via `planeFor` and returns `FeatureModule[]` from `hierarchyModule`, `promotionModules`, `recallModules`, `budgetModule`, `fusionModule`, `lineageModule`, `deliveryModule`, `forgetModules`, `secretRewriteModule`, and `consolidationModules`. Those factories are called only there in the given source, except `readableBanks` from `packages/mcp-server/src/dataplane/features/memory/early/recall.ts`, also imported by `packages/mcp-server/src/dataplane/features/memory/early/ranking.ts`, and `recallFilter` from `packages/mcp-server/src/dataplane/features/memory/early/filter.ts`, called inside `recall.ts`. `packages/mcp-server/src/dataplane/features/memory/early/shared.ts` exports the shared boundary used across the module: `Plane`, `EarlyOptions`, `planeFor`, schemas `NO_INPUT`, `ID`, `BANK`, `DOCUMENT_ID`, `TEXT`, and helpers `putDocument`, `readDocument`, `removeDocument`, `allGone`, `indexOf`, `readEntry`, `readEntries`, `inForce`, `isForgotten`, `isPrivateScope`, `textHash`, `entryDocumentId`, `entryCopies`, `sharedWithLiveEntry`, `entryItem`, and `message`. `filter.ts` exports `RecallFilter` (`keep`, `current`) and `recallFilter(context)`. `testkit.ts` exports `world()`, `tree()`, actors `OMP`, `OTHER`, `OPERATOR`, and `WorldOptions` for tests.

## Contracts

In `packages/mcp-server/src/dataplane/features/memory/early/shared.ts`, `inForce` requires a non-null entry with no `superseded_by`; `indexOf` throws when `deps.substrate.index` is absent; `putDocument` returns `transient: true` when Hindsight is unconfigured, while `readDocument` returns `ok: false` in that case. `hierarchy.ts` refuses duplicate bank keys, undeclared parents or edge endpoints, and a second manifest hash for an already-applied generation; `verify` and `repair` require `differences` to read back equal. `promotion.ts` refuses promotion for non-in-force, private-scope, unprovenanced, or non-tree-readable entries, and for banks outside the entry lineage; `nominate` requires at least two distinct corroborating writers unless an operator forces it, and `apply` requires the document to read back present. `consolidation.ts` groups only same-scope, same-kind entries with word overlap at least `0.3`, summarises groups of at least `3`, and withdraws rather than rebuilds a summary when fewer than `2` live members remain. `forget.ts` binds creation and `commit` to a recomputed `planDigest`, returning `stale-plan` on mismatch, and moves to `COMPLETE` only when every layer receipt has `reached: true`. `recall.ts` bounds walks by `maxHops`, `maxBanks`, `tokenBudget`, and `timeMs`, and `serve`/`truncate` guards split on whether any step outcome is `budget`. `ranking.ts` caps retained hits strictly below each level allotment in `fill`, and `assemble` requires `usedTokens <​= budget`. `secret-rewrite.ts` requires the stored document to match the pattern at creation and to no longer match (or be absent) for `rewritten`.

## Connections

The module depends on `zod` for input schemas, `canonicalJson`/`sha256Hex` from `packages/mcp-server/src/event.ts`, Hindsight operations from `packages/mcp-server/src/planes/hindsight.ts`, routing and lineage from `packages/mcp-server/src/dataplane/bank-router.ts` and `packages/mcp-server/src/dataplane/bank-tree.ts`, catalogue types from `packages/mcp-server/src/dataplane/catalogue/memory.ts`, the feature engine in `packages/mcp-server/src/dataplane/engine/types.ts`, and shared record/tree helpers `allRecords`, `treeView`, and `secretRewrites` from `packages/mcp-server/src/dataplane/features/memory/common.ts`. All Hindsight and index access in these files passes through `shared.ts` (`Plane`, `putDocument`, `readDocument`, `removeDocument`, `indexOf`) except where `recall.ts`, `hierarchy.ts`, `forget.ts`, and `secret-rewrite.ts` import plane or index functions directly. `testkit.ts` wires `HindsightFake` and an in-memory `FakeIndex` into `createEarlyMemoryModules` via `testHarness`.

## Review notes

Check any change to `shared.ts` against every caller, since `entryCopies`, `entryDocumentId`, and `inForce` jointly determine which banks are written, filtered, and deleted. In `forget.ts` and `promotion.ts`, verify the `sharedWithLiveEntry`/subject-document paths still skip documents now owned by a live entry before deletion. In `consolidation.ts`, re-check the `summarisedIds`, `members`, and staleness guards together: summaries are created, refreshed, and withdrawn from three different state machines sharing `membersHash`. In `recall.ts`, confirm `filter.keep` and `filter.current` are both still applied, since hits pass the cheap per-hit test before entry and summary currency checks. In `ranking.ts`, note `backoff` in `lineage.ts` delivery and `claims` in `hierarchy.ts` are in-memory maps, so restart behaviour changes if their persistence changes.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/memory/common.ts`
- `packages/mcp-server/src/dataplane/features/memory/index.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/conflicts.ts`
- `packages/mcp-server/src/dataplane/features/recall/shared.ts`
- `packages/mcp-server/src/memory-recall-dataplane.ts`

## Files

- `packages/mcp-server/src/dataplane/features/memory/early/consolidation.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/filter.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/forget.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/hierarchy.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/index.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/lineage.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/promotion.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/ranking.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/recall.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/secret-rewrite.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/shared.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/testkit.ts`
