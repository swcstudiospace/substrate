<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/corpus","sourcesHash":"5acc9194e67ae3309c74377da79250f9dd6a6849e0c8a738f29ea5ba5d2892f2","sourceSha":"c8e06b5326be623c8bc197ef17949b7925fb6271","sources":["packages/mcp-server/src/dataplane/features/corpus/corpus.testkit.ts","packages/mcp-server/src/dataplane/features/corpus/deletes.ts","packages/mcp-server/src/dataplane/features/corpus/digest-gap.ts","packages/mcp-server/src/dataplane/features/corpus/dispute-neardup.ts","packages/mcp-server/src/dataplane/features/corpus/drift-extract.ts","packages/mcp-server/src/dataplane/features/corpus/hooks.ts","packages/mcp-server/src/dataplane/features/corpus/host.ts","packages/mcp-server/src/dataplane/features/corpus/index.ts","packages/mcp-server/src/dataplane/features/corpus/jobs-migration.ts","packages/mcp-server/src/dataplane/features/corpus/refusal-rescan.ts","packages/mcp-server/src/dataplane/features/corpus/regression-root.ts","packages/mcp-server/src/dataplane/features/corpus/skip-sync.ts"]} -->
# packages/mcp-server/src/dataplane/features/corpus

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the corpus dataplane features CF-CORPUS-01 through CF-CORPUS-17 as durable feature records, plus the fakes used to test them.

## Interface

`packages/mcp-server/src/dataplane/features/corpus/index.ts` exports `CORPUS_MODULES`, aggregating the modules from `packages/mcp-server/src/dataplane/features/corpus/drift-extract.ts`, `packages/mcp-server/src/dataplane/features/corpus/deletes.ts`, `packages/mcp-server/src/dataplane/features/corpus/refusal-rescan.ts`, `packages/mcp-server/src/dataplane/features/corpus/digest-gap.ts`, `packages/mcp-server/src/dataplane/features/corpus/dispute-neardup.ts`, `packages/mcp-server/src/dataplane/features/corpus/skip-sync.ts`, `packages/mcp-server/src/dataplane/features/corpus/regression-root.ts`, and `packages/mcp-server/src/dataplane/features/corpus/jobs-migration.ts`. It re-exports `CorpusHost`, `oweDelete`, `adjustFeedback`, `demotedCopies`, `recordReport`, `driftBaseline`, `afterIngest`, `gateIngest`, `notePlan`, and `acceptRefresh`. `packages/mcp-server/src/dataplane/features/corpus/hooks.ts` calls several of these internally from `notePlan`, `gateIngest`, and `afterIngest`; `packages/mcp-server/src/dataplane/features/corpus/corpus.testkit.ts` exports `Corpus`, `world`, `event`, `read`, `list`, `record`, `OPERATOR`, `OMP`, `CURSOR`, `REPO`, `START`, and `sha256Hex` for feature tests. Individual files also export feature ids, key helpers such as `driftPrefix`, `disputeKey`, `pairKey`, `digestKey`, `holdKey`, `skipKey`, and `regressionKey`, and helpers such as `overThreshold`, `repositoryRoots`, `recordRefusal`, and `serverRuleset`.

## Contracts

`packages/mcp-server/src/dataplane/features/corpus/host.ts` defines `hostOf`, which returns `null` when `corpusHost` is absent or returns `null`; sweeps in several modules then throw `NO_CORPUS`, while guards, hooks, and helpers variously return `NO_CORPUS`, return empty results, or skip work. `operatorOnly` permits server or operator actors. Records are keyed by truncated SHA-256 values via `short` or by `docKey` as `repo:path`. Delete debt in `packages/mcp-server/src/dataplane/features/corpus/deletes.ts` gives up after 5 attempts, leaves debt unchanged when the plane answers `unknown`, and reclaims it when a row or docs record holds the document again. Bulk removal holds apply when `overThreshold` sees more than 25 removals or more than 25% with more than 1 removal; approval requires every held path still active at its held hash, and `applyHold` lapses the hold on a `changed` tombstone. Extraction repair in `packages/mcp-server/src/dataplane/features/corpus/drift-extract.ts` caps attempts at 3, audits in slices of 25, and stops the slice on an `unknown` probe. Hooks wrap bookkeeping in `attempt`, which writes a truncated message to stderr and continues; `gateIngest` sets `regressionCheck` to `skipped` when the regression check throws. `adjustFeedback` returns the input counts on any error, and `acceptRefresh` returns `{ durable: false }` when creation throws.

## Connections

The modules depend on the feature engine types in `packages/mcp-server/src/dataplane/engine/types.ts`, catalogue types, shared validators from `packages/mcp-server/src/dataplane/features/core/shared.ts`, and `CorpusHost` methods for the manifest store, plane lookup and deletion, stored text, probes, tombstoning, version history, retrieval gaps, search, reporters, embedding coverage and migration, and docs refresh. They also call substrate methods including `corpusHost`, `latestDocsVersion`, `scopedRepoRefusal`, `corpusNeardup`, `corpusAnchor`, and `emit`, and ledger walking for root and sync features.

## Review notes

Check state-machine `from` states, role and guard changes, and event names together, because actions, sweeps, and hooks all drive the same records. Check key construction where `short` truncates hashes to 32 characters and where sorted rows, paths, and shas must stay index-aligned in holds. Check `null`-host, plane-`unknown`, and changed-hash paths, since several flows intentionally move nothing or return the original input there. In `packages/mcp-server/src/dataplane/features/corpus/dispute-neardup.ts`, check the module-level `measured` map is populated by the create guard and consumed by `data`. In `packages/mcp-server/src/dataplane/features/corpus/skip-sync.ts`, check the per-substrate memo caches, writer stamping, and repo-grant filtering. In `packages/mcp-server/src/dataplane/features/corpus/jobs-migration.ts`, check lease expiry, attempt limits, and that `embeddings.save` returning `false` does not increment `migrated`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/server/corpus-host.ts`

## Files

- `packages/mcp-server/src/dataplane/features/corpus/corpus.testkit.ts`
- `packages/mcp-server/src/dataplane/features/corpus/deletes.ts`
- `packages/mcp-server/src/dataplane/features/corpus/digest-gap.ts`
- `packages/mcp-server/src/dataplane/features/corpus/dispute-neardup.ts`
- `packages/mcp-server/src/dataplane/features/corpus/drift-extract.ts`
- `packages/mcp-server/src/dataplane/features/corpus/hooks.ts`
- `packages/mcp-server/src/dataplane/features/corpus/host.ts`
- `packages/mcp-server/src/dataplane/features/corpus/index.ts`
- `packages/mcp-server/src/dataplane/features/corpus/jobs-migration.ts`
- `packages/mcp-server/src/dataplane/features/corpus/refusal-rescan.ts`
- `packages/mcp-server/src/dataplane/features/corpus/regression-root.ts`
- `packages/mcp-server/src/dataplane/features/corpus/skip-sync.ts`
