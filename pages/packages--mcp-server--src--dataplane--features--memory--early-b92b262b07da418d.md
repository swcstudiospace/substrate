<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/memory/early","sourcesHash":"5b4d967afd4a0ca0523966326e5ba99eda74d73d9f7f9623144b8c67a76863cc","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/features/memory/early/consolidation.ts","packages/mcp-server/src/dataplane/features/memory/early/filter.ts","packages/mcp-server/src/dataplane/features/memory/early/forget.ts","packages/mcp-server/src/dataplane/features/memory/early/hierarchy.ts","packages/mcp-server/src/dataplane/features/memory/early/index.ts","packages/mcp-server/src/dataplane/features/memory/early/lineage.ts","packages/mcp-server/src/dataplane/features/memory/early/promotion.ts","packages/mcp-server/src/dataplane/features/memory/early/ranking.ts","packages/mcp-server/src/dataplane/features/memory/early/recall.ts","packages/mcp-server/src/dataplane/features/memory/early/secret-rewrite.ts","packages/mcp-server/src/dataplane/features/memory/early/shared.ts","packages/mcp-server/src/dataplane/features/memory/early/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/memory/early

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the early memory data-plane features, from bank provisioning and recall to promotion, delivery, forgetting, redaction rewrites, and consolidation.

## Interface

`packages/mcp-server/src/dataplane/features/memory/early/index.ts` exports `createEarlyMemoryModules(options)` and `EARLY_MODULES`; it constructs one `Plane` via `planeFor` and returns modules from `hierarchyModule`, `promotionModules`, `recallModules`, `budgetModule`, `fusionModule`, `lineageModule`, `deliveryModule`, `forgetModules`, `secretRewriteModule`, and `consolidationModules`.

`packages/mcp-server/src/dataplane/features/memory/early/shared.ts` exports `EarlyOptions`, `Plane`, `planeFor`, schemas `NO_INPUT`, `ID`, `BANK`, `DOCUMENT_ID`, `TEXT`, document helpers `putDocument`, `readDocument`, `removeDocument`, `allGone`, index helpers `indexOf`, `readEntry`, `readEntries`, predicates `inForce`, `isForgotten`, `isPrivateScope`, and copy helpers `entryDocumentId`, `entryCopies`, `entryItem`, `sharedWithLiveEntry`, `textHash`, `message`.

Other exports are `hierarchyModule` in `packages/mcp-server/src/dataplane/features/memory/early/hierarchy.ts` (`CF-MEMORY-01`), `promotionModules` in `packages/mcp-server/src/dataplane/features/memory/early/promotion.ts` (`CF-MEMORY-02/03`), `recallModules` and `readableBanks` in `packages/mcp-server/src/dataplane/features/memory/early/recall.ts` (`CF-MEMORY-04/05`), `recallFilter` and `RecallFilter` in `packages/mcp-server/src/dataplane/features/memory/early/filter.ts`, `budgetModule` and `fusionModule` in `packages/mcp-server/src/dataplane/features/memory/early/ranking.ts` (`CF-MEMORY-06/07`), `lineageModule` and `deliveryModule` in `packages/mcp-server/src/dataplane/features/memory/early/lineage.ts` (`CF-MEMORY-08/09`), `forgetModules` and `LayerReceipt` in `packages/mcp-server/src/dataplane/features/memory/early/forget.ts` (`CF-MEMORY-10/11`), `secretRewriteModule` in `packages/mcp-server/src/dataplane/features/memory/early/secret-rewrite.ts` (`CF-MEMORY-12`), and `consolidationModules` in `packages/mcp-server/src/dataplane/features/memory/early/consolidation.ts` (`CF-MEMORY-13/14`). `packages/mcp-server/src/dataplane/features/memory/early/testkit.ts` exports `world`, `tree`, `OMP`, `OTHER`, and `OPERATOR` for tests.

## Contracts

`inForce` in `shared.ts` means non-null and `superseded_by` unset; `isForgotten` checks a `forgotten:` prefix. Many creates and actions return a refusal string when an entry is not in force.

`hierarchy.ts` keys a generation by generation plus manifest hash, rejects duplicate bank keys, undeclared parents or edge endpoints, and bank names rejected by `parseBankName`; `apply` refuses a second manifest hash for a generation already applied or claimed in-process. `verify` and `repair` require zero differences from `differences`; `retire` requires another newer `LIVE` record.

`promotion.ts` refuses private scopes, entries without `source_event`, non-tree-readable entries, and targets outside `bankLineage(routeMemory(entry)).slice(1)`. `nominate` requires at least two distinct corroborating writers unless an operator forces it; `apply` requires the promoted document to read back and no contradiction from `contradiction`. Retraction creation requires a prior promotion and that the stated cause still holds for the source entry.

`recall.ts` checks start-bank readability, then walks breadth-first bounded by `maxBanks`, `maxHops`, `tokenBudget`, and `timeMs`; `serve` and `truncate` are mutually guarded on whether any step outcome is `budget`. `filter.ts` `keep` excludes documents listed by retraction, rewrite, or rejected-promotion records and hits whose `entry_id` is retracted; `current` drops entry hits with an index marker and summary hits unless a `FRESH` `CF-MEMORY-14` record exists whose members all read back in force.

`ranking.ts` `budgetModule` allocates floors then shares and its `assemble` guard requires `usedTokens <​= budget`. `fusionModule` groups only by shared `sourceEvent` or `documentId`, filters unreadable banks, drops groups containing forgotten entries, and `serve` stops adding hits once the next cost would exceed `tokenBudget`.

`lineage.ts` requires provenance resolution before `deliver`, which checks `source_event` metadata on read-back. `deliveryModule` requires `contentHash` to equal `textHash(entry.text)`, moves failures to `RETRYING`, and `exhaust` requires a permanent/gone outcome or an elapsed `retryUntil`.

`forget.ts` creation and `commit` recompute `planDigest` and refuse `stale-plan` on mismatch; `commit` recomputes copies. `complete` requires every layer receipt `reached`; `incomplete` requires at least one unreached. Probe `clean` requires zero leaks and zero unprobed banks; `leaked` requires at least one leak.

`secret-rewrite.ts` validates the pattern as a regular expression and requires it to match the stored document before creation; `rewritten` requires the document gone or no longer matching, `failed` is its complement.

`consolidation.ts` uses `MIN_GROUP = 3`, `MIN_REMAINING = 2`, and Jaccard word overlap `>= 0.3` over `normalizeAssertion` tokens within equal scope and kind. Summary creation requires an area bank; `summarised` requires the document to read back. Staleness `rebuild` requires at least `MIN_REMAINING` live members, `withdraw` requires fewer, and `refresh` requires the stored `members_hash` to equal `membersHash(memberEntryIds)`.

## Connections

These files depend on `zod`, `canonicalJson`/`sha256Hex`, `normalizeAssertion`, `MemoryEntry` types, `routeMemory`, `BANK_TREE`/`bankLineage`/`treeBankName`, catalogue memory types, and the feature engine in `packages/mcp-server/src/dataplane/features/memory/early/shared.ts` siblings under `../../../engine/types.ts`. They use `allRecords`, `treeView`, and `secretRewrites` from `../common.ts`, Hindsight functions from `planes/hindsight.ts`, the substrate index via `indexOf`, and `redact`/`redactPattern`. `testkit.ts` wires a `HindsightFake`, an in-memory index, a stub substrate, and `testHarness`.

## Review notes

Check any change to state names, `from`/`to` pairs, roles, key functions, or sweep intervals in each `feature` definition, since sweeps drive stuck or pending records: hierarchy every 300s, several modules every 60s, delivery every 30s, forget/probe/secret-rewrite every 120s, consolidation job every 3600s and staleness every 60s.

Check guard/data/effect ordering: several effects act on `context.moved.data`, read documents back before moving, or delete documents in `reject`, `withdraw`, retraction, and forget paths. Verify shared subject documents are not deleted when `sharedWithLiveEntry` or the surface shared check applies.

Check bounds when inputs change: entry and hit arrays are capped at 50, 128, 200, or 1000 depending on the schema, text is truncated in recall and summaries, and `message` truncates error text to 300 characters.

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
