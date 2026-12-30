<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/corpus","sourcesHash":"b3b60437044e36fcd4db8312774832a0a92a80a2d0f0abe36842f8116322c4f4","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/features/corpus/corpus.testkit.ts","packages/mcp-server/src/dataplane/features/corpus/deletes.ts","packages/mcp-server/src/dataplane/features/corpus/digest-gap.ts","packages/mcp-server/src/dataplane/features/corpus/dispute-neardup.ts","packages/mcp-server/src/dataplane/features/corpus/drift-extract.ts","packages/mcp-server/src/dataplane/features/corpus/hooks.ts","packages/mcp-server/src/dataplane/features/corpus/host.ts","packages/mcp-server/src/dataplane/features/corpus/index.ts","packages/mcp-server/src/dataplane/features/corpus/jobs-migration.ts","packages/mcp-server/src/dataplane/features/corpus/refusal-rescan.ts","packages/mcp-server/src/dataplane/features/corpus/regression-root.ts","packages/mcp-server/src/dataplane/features/corpus/skip-sync.ts"]} -->
# packages/mcp-server/src/dataplane/features/corpus

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the corpus dataplane features CF-CORPUS-01 to CF-CORPUS-17 as stateful feature records covering drift, extraction repair, deletes, refusals, rescans, digests, gaps, disputes, near-duplicates, skips, sync, regressions, roots, proofs, refresh jobs, and embedding migration.

## Interface

`packages/mcp-server/src/dataplane/features/corpus/index.ts` exports `CORPUS_MODULES`, aggregating `driftExtractModules`, `deleteModules`, `refusalRescanModules()`, `digestGapModules`, `disputeNeardupModules`, `skipSyncModules`, `regressionRootModules`, and `jobMigrationModules`. It re-exports `CorpusHost`, `oweDelete`, `adjustFeedback`, `demotedCopies`, `recordReport`, `driftBaseline`, `afterIngest`, `gateIngest`, `notePlan`, and `acceptRefresh`.

`packages/mcp-server/src/dataplane/features/corpus/host.ts` exports the `CorpusHost` interface plus `hostOf`, `activeRow`, `docKey`, `short`, `groupByRepo`, `grantedTo`, `operatorOnly`, `NO_CORPUS`, `Path`, `Note`, and `Rules`. `packages/mcp-server/src/dataplane/features/corpus/hooks.ts` exports `PathRef`, `PlanReport`, `Gate`, `notePlan`, `gateIngest`, and `afterIngest`. `packages/mcp-server/src/dataplane/features/corpus/corpus.testkit.ts` exports `Corpus`, `world`, `event`, `read`, `list`, `record`, `OPERATOR`, `OMP`, `CURSOR`, `REPO`, `START`, and `sha256Hex` for feature tests.

## Contracts

Features are created and transitioned through `creation` and `action` definitions with explicit `from`/`to` states, roles, Zod inputs, guards, optional locks, data transforms, effects, and events. Guards re-check current state through `hostOf` and `activeRow`, including active manifest state, SHA-256 equality, repository grants, claimant or operator identity, lease expiry via `past`, attempt limits (`DEBT_ATTEMPTS = 5`, repair `MAX_ATTEMPTS = 3`, refresh `ATTEMPTS = 3`), and hold thresholds in `overThreshold` (`HOLD_COUNT = 25`, `HOLD_SHARE = 0.25`).

When `hostOf(context)` returns `null`, behaviour varies by entry point: `notePlan` returns an empty withheld set, `gateIngest` returns the request unchanged with `regressionCheck: "skipped"`, `afterIngest` returns, and several sweeps throw `NO_CORPUS`. In `hooks.ts`, `attempt` catches each bookkeeping step, writes a truncated message to `process.stderr`, and continues. `adjustFeedback` returns the original counts on error, `acceptRefresh` returns `{ durable: false }` on failure, and `gateIngest` sets `regressionCheck` to `"skipped"` when regression checking throws.

## Connections

All feature files depend on `action`, `creation`, `feature`, and related engine types from `../../engine/types.ts`, catalogue types from `../../catalogue/corpus.ts`, and shared validators from `../core/shared.ts`. `host.ts` depends on `CorpusStore` and `ManifestRow`, `LightragBulkPlane`, `YieldVerdict`, `GapRow`, `authorizeRepo`, and `Substrate`. Feature code calls host capabilities for manifest rows, plane lookup and deletion, stored text, probing, tombstoning, version history, retrievals, search, reporters, embeddings, and refresh. `hooks.ts` also uses projection parsing from `../../../corpus/ingest.ts` and `findingRules` from `../../../docs-ingest.ts`; `regression-root.ts` uses corpus root construction from `../../../corpus/root.ts` and ledger walking; `skip-sync.ts` reads ledger sync and target events.

## Review notes

Check that any new or changed action preserves its `from` states, role, guard, and event name, and that guards still verify the live row, hash, grant, lease, and attempt count rather than trusting record data alone. Verify `null`-host behaviour matches neighbouring code in the same file, since it differs between silent return, empty result, and throwing `NO_CORPUS`. For changes in `hooks.ts`, check ordering among skip holds, bulk-removal holds, regression holds, tombstone withholding, and per-step `attempt` isolation. For sweeps, check cursor or lease handling, replay handling such as `reopen` and `rehold`, lock keys, and that state is re-read after asynchronous plane, probe, search, embedding, or ledger calls.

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
