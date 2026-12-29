<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/memory/early","sourcesHash":"43e2ee662fe3e3bcb9df0c2cd1c3e9e346e10b9191998152b6ae8a6dbdf44f1d","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/dataplane/features/memory/early/consolidation.ts","packages/mcp-server/src/dataplane/features/memory/early/filter.ts","packages/mcp-server/src/dataplane/features/memory/early/forget.ts","packages/mcp-server/src/dataplane/features/memory/early/hierarchy.ts","packages/mcp-server/src/dataplane/features/memory/early/index.ts","packages/mcp-server/src/dataplane/features/memory/early/lineage.ts","packages/mcp-server/src/dataplane/features/memory/early/promotion.ts","packages/mcp-server/src/dataplane/features/memory/early/ranking.ts","packages/mcp-server/src/dataplane/features/memory/early/recall.ts","packages/mcp-server/src/dataplane/features/memory/early/secret-rewrite.ts","packages/mcp-server/src/dataplane/features/memory/early/shared.ts","packages/mcp-server/src/dataplane/features/memory/early/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/memory/early

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the early memory features CF-MEMORY-01 to CF-MEMORY-14, which manage bank hierarchies, promotion, recall, delivery, forgetting, redaction, and consolidation across Hindsight banks.

## Interface

- `packages/mcp-server/src/dataplane/features/memory/early/index.ts` exports `createEarlyMemoryModules(options)` and `EARLY_MODULES`; it builds one `Plane` via `planeFor` and returns modules from `hierarchyModule`, `promotionModules`, `recallModules`, `budgetModule`, `fusionModule`, `lineageModule`, `deliveryModule`, `forgetModules`, `secretRewriteModule`, and `consolidationModules`.
- `packages/mcp-server/src/dataplane/features/memory/early/shared.ts` exports `Plane`, `EarlyOptions`, `planeFor`, the Zod fragments `NO_INPUT`, `ID`, `BANK`, `DOCUMENT_ID`, `TEXT`, and the helpers `putDocument`, `readDocument`, `removeDocument`, `allGone`, `indexOf`, `readEntry`, `readEntries`, `inForce`, `isForgotten`, `isPrivateScope`, `textHash`, `entryDocumentId`, `entryCopies`, `sharedWithLiveEntry`, `entryItem`, and `message`, used by the sibling feature files.
- `packages/mcp-server/src/dataplane/features/memory/early/filter.ts` exports `RecallFilter` and `recallFilter(context)`; `packages/mcp-server/src/dataplane/features/memory/early/recall.ts` exports `recallModules`, `readableBanks`, `WalkHit`, and `WalkData`, with `readableBanks` also imported by `packages/mcp-server/src/dataplane/features/memory/early/ranking.ts`.
- `packages/mcp-server/src/dataplane/features/memory/early/testkit.ts` exports `OMP`, `OTHER`, `OPERATOR`, `world`, and `tree` for tests of these modules.

## Contracts

- InForce means non-null and `superseded_by` unset in `packages/mcp-server/src/dataplane/features/memory/early/shared.ts`; `indexOf` throws when `deps.substrate.index` is absent, and `putDocument` returns `{ ok: false, transient: true }` when Hindsight is unconfigured.
- `packages/mcp-server/src/dataplane/features/memory/early/hierarchy.ts` rejects duplicate bank keys, undeclared parents or edge endpoints, and a second manifest hash for an applied generation; `verify` and `repair` require `differences` to read back empty.
- `packages/mcp-server/src/dataplane/features/memory/early/promotion.ts` requires an in-force, provenanced, non-private entry whose `toBank` is a lineage parent; `nominate` requires at least two distinct corroborating writers unless an operator forces it, contradiction blocks `apply`, and retraction creation requires a promoted entry whose cause still holds.
- `packages/mcp-server/src/dataplane/features/memory/early/recall.ts` denies unreadable start banks, bounds the walk by `maxBanks`, `timeMs`, and `tokenBudget`, and chooses `serve` only when no step has outcome `budget`; path records expire after `RETENTION_MS`.
- `packages/mcp-server/src/dataplane/features/memory/early/ranking.ts` keeps a level strictly under its allotment in `fill`, guards `assemble` on `usedTokens <​= budget`, groups fusion hits only by shared `sourceEvent` or `documentId`, and drops fused hits with forgotten entry ids or deleted documents.
- `packages/mcp-server/src/dataplane/features/memory/early/forget.ts` rechecks the plan digest at creation and commit, does not delete a `subj_` document shared with a live entry, moves to `COMPLETE` only when every layer receipt is reached, and treats a probe as clean only with zero leaks and zero unprobed banks.
- `packages/mcp-server/src/dataplane/features/memory/early/consolidation.ts` groups only same-scope, same-kind entries with word overlap at least `ALIKE`, summarises groups of at least `MIN_GROUP`, requires the retained document to read back before `summarised`, and withdraws a summary when fewer than `MIN_REMAINING` live members remain.

## Connections

These files depend on `zod`, `canonicalJson` and `sha256Hex` from `packages/mcp-server/src/event.ts`, `normalizeAssertion`, bank routing and tree helpers, catalogue types, engine `feature`/`action`/`creation`/`query` builders, `allRecords` and `treeView` from the memory common module, and Hindsight plane functions; runtime access goes through `FeatureDeps.substrate` for the index, Anda port, warehouse search, `memoryForget`, `memoryBankLink`, and ledger walking.

## Review notes

Check key and hash derivations in `creation` blocks, since they determine record identity and replay behaviour; check that server-role transitions re-read Hindsight or the index in their guards rather than trusting the preceding write; check role checks (`operator`, `surface`, `owner`, `server`) on any new action; check shared-document and live-owner exemptions before adding any new deletion path; and check sweep intervals and retry guards, which are the only recovery path when a write or probe is interrupted.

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
