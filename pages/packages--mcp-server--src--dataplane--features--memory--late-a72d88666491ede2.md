<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/memory/late","sourcesHash":"60231658b2dcb573ca96e8f2b17c43b32569bf8e839a7b3c1c531d77b41b04d9","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/memory/late/asof.ts","packages/mcp-server/src/dataplane/features/memory/late/capacity.ts","packages/mcp-server/src/dataplane/features/memory/late/claims.ts","packages/mcp-server/src/dataplane/features/memory/late/conflicts.ts","packages/mcp-server/src/dataplane/features/memory/late/corroboration.ts","packages/mcp-server/src/dataplane/features/memory/late/edges.ts","packages/mcp-server/src/dataplane/features/memory/late/exposure.ts","packages/mcp-server/src/dataplane/features/memory/late/identity.ts","packages/mcp-server/src/dataplane/features/memory/late/index.ts","packages/mcp-server/src/dataplane/features/memory/late/mirror.ts","packages/mcp-server/src/dataplane/features/memory/late/outcomes.ts","packages/mcp-server/src/dataplane/features/memory/late/rebuild.ts","packages/mcp-server/src/dataplane/features/memory/late/replay.ts","packages/mcp-server/src/dataplane/features/memory/late/shared.ts","packages/mcp-server/src/dataplane/features/memory/late/testkit.ts","packages/mcp-server/src/dataplane/features/memory/late/trust.ts","packages/mcp-server/src/dataplane/features/memory/late/warnings.ts"]} -->
# packages/mcp-server/src/dataplane/features/memory/late

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory implements the late memory features CF-MEMORY-15 to CF-MEMORY-28 as dataplane feature modules over the index, Hindsight banks, and the Anda nexus.

## Interface

- `packages/mcp-server/src/dataplane/features/memory/late/index.ts` exports `createLateModules(ports, admission)`, `BANK_ADMISSION`, and `LATE_MODULES`; `createLateModules` returns, in order, trust, corroboration, the two conflict modules, identity, mirror, capacity, edge, outcome, replay, rebuild, as-of, exposure, and warning modules. `LATE_MODULES` is built from `defaultPorts` and the shared `BANK_ADMISSION` from `packages/mcp-server/src/dataplane/features/memory/late/capacity.ts`.
- Feature factories taking `LatePorts`: `asofModule`, `capacityModule`, `conflictModules`, `edgeModule`, `exposureModule`, `mirrorModule`, `rebuildModule`, `replayModule`, `warningModule` in their same-named files. Value modules exported directly: `corroborationModule`, `identityModule`, `outcomeModule`, `trustModule`.
- Cross-module helpers: `bankAdmission()`/`BankAdmission` and `readClaims`/`claimKeyOf`/`ClaimRef`/`StoredClaim`/`ClaimRead` (`packages/mcp-server/src/dataplane/features/memory/late/claims.ts`), `contestedClaims` and `RULING_DEADLINE_MS` (`packages/mcp-server/src/dataplane/features/memory/late/conflicts.ts`), `edgeKey` (exposure), `topicFactor` and trust constants (trust), `MIRROR_LAG_LIMIT_MS`, `SESSION_LOST_MS`, `REPLAY_ERROR_BUDGET`, `WARNING_DEADLINE_MS`.
- `packages/mcp-server/src/dataplane/features/memory/late/shared.ts` exports `LatePorts`, `defaultPorts`, `sha`, `shortHash`, `normalizeText`, `textHash`, `tokens`, `requireIndex`, `NO_INDEX`, `isRetired`, `isForgotten`, `chainHead`, `documentIdOf`, `treeDocumentId`, and `liveEntries`. `packages/mcp-server/src/dataplane/features/memory/late/testkit.ts` exports test actors, `NOW`, `entry`, `event`, and the in-memory `World`. No caller outside this directory is shown in the given source except through `createLateModules`/`LATE_MODULES`.

## Contracts

- Missing index: creations and guards return `NO_INDEX` or `requireIndex` throws; `history` in `packages/mcp-server/src/dataplane/features/memory/late/asof.ts` converts any receipt-read failure into an error string, and its `cut`/`unavailable` pair is driven by whether that string appears. As-of `answer` skips null or forgotten entries, other surfaces' `agent:` entries, and non-matching token sets, caps results at 20, and labels an entry `superseded-since` only when its successor was created after `asOf`.
- Access is re-checked at action time, not only creation: as-of `answer`, capacity admission, edge `preview`, mirror `repair`, and conflict reads (`mayRead` plus author exclusion in conflicts) each re-derive rights from the current actor and bank/index state.
- Capacity (`capacity.ts`): `admit` refuses non-`MEMORY_KINDS` kinds only while a `SATURATED` record exists for the bank, counting refusals in a process-local map. Compaction drops at most 200 documents, never `decision`/`warning` entries or the summary document itself, and `settle` recomputes `removed` from fresh counts; `raise` accepts only a strictly larger limit.
- Conflicts (`claims.ts`, `conflicts.ts`): `readClaims` pages at most 10×100 index entries, keeps only exact-subject unsuperseded entries, and adds a system to `unchecked` on index incompleteness/failure, absent Hindsight config, unconfigured Anda, or failed reads. Detection confirms only if a re-read still holds ≥2 distinct hashes, clears only when not blind and <​2 remain, authors cannot take or rule their own case, `supersede` requires operator, `governedForget`, matching `version`, and a `winnerRef` among the claims; `RULING_DEADLINE_MS` is 24h.
- Corroboration (`corroboration.ts`): creation requires the entry's writer to equal the actor surface and its scope/kind/subject to match; standing sorts by creation time then entry id, ignores retired entries, treats the first in-force hash as the claim, and counts a source independent only under its source-event rules.
- Edges/exposure: self-links and unparsable banks are rejected, preview replays only when the proposer may read the target, operator approval with `history: "none"` requires `acceptNoHistory`, and a refused bank link fails the guard. Exposure flags only `informs` edges from non-surface banks whose target readers exceed source readers; topology queries return `shadow` mode until a clean audit matches the current hash.
- Identity/mirror/outcomes/rebuild/replay/trust/warnings enforce their stated thresholds in code: resemblance ≥0.6 proposes but only exact matches link; mirror diverges on refusal or after `MIRROR_LAG_LIMIT_MS`; outcome `use`/`ignore`/`lose` depend on ledger citation, session end, and 24h inactivity; rebuild marks expired or empty-text entries missing; replay requires a `*` reader source and pauses at 5 errors per 200-batch; trust rejects self-verification and ages evidence at 90 days; warnings reject guests and require token-overlap score ≥0.5 within an 800ms recall deadline, returning no warnings on any recall failure.

## Connections

- All modules depend on `../../../engine/types.ts` (`feature`, `creation`, `action`, `query`) and catalogue types in `../../../catalogue/memory.ts`; shared traversal uses `../common.ts` (`allRecords`, `treeView`).
- External systems are reached only via `LatePorts` (`hindsight()`, `fetchImpl`, `prefix()`), `deps.substrate.index`, `deps.substrate.andaPort?.()`, `deps.substrate.memoryForget`/`memoryBankLink`, and `deps.sql`/`walkLedger`; Hindsight calls come from `../../../../planes/hindsight.ts`, bank parsing/tree routing from `../../../../memory-banks.ts`, `../../../bank-router.ts`, and `../../../bank-tree.ts`.

## Review notes

- Guards and `data` functions frequently repeat the same external reads (as-of `history`, capacity `count`/`droppable`, conflicts `reread`), so check for divergence between the guard result and the data actually written, and for repeated side-effect-free but costly scans.
- Check every new state transition for role, `from` states, and re-checks of index/Hindsight/Anda availability, since several actions assume the guard's reads are still current.
- Watch bounded slices (`slice(-500)`, 20 items, 100 hits, 200 batches, 50 pages in `liveEntries`) and the module-level `scanned` cursors in identity and mirror, which reset on restart and replay creations.
- Verify `unchecked`/`unknown` results are never treated as clear or clean by new callers, and that time comparisons (`Date.parse`, deadline and lag checks) handle unparseable timestamps.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/features/memory/index.ts`
- `packages/mcp-server/src/memory-recall-dataplane.ts`

## Files

- `packages/mcp-server/src/dataplane/features/memory/late/asof.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/capacity.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/claims.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/conflicts.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/corroboration.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/edges.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/exposure.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/identity.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/index.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/mirror.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/outcomes.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/rebuild.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/replay.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/shared.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/testkit.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/trust.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/warnings.ts`
