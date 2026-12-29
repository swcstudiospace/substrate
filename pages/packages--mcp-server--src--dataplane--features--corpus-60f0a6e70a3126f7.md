<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/corpus","sourcesHash":"129cddd05be6188c0973c7743180d544eed42150cf0414eaccaf38e4e4b41c11","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/dataplane/features/corpus/corpus.testkit.ts","packages/mcp-server/src/dataplane/features/corpus/deletes.ts","packages/mcp-server/src/dataplane/features/corpus/digest-gap.ts","packages/mcp-server/src/dataplane/features/corpus/dispute-neardup.ts","packages/mcp-server/src/dataplane/features/corpus/drift-extract.ts","packages/mcp-server/src/dataplane/features/corpus/hooks.ts","packages/mcp-server/src/dataplane/features/corpus/host.ts","packages/mcp-server/src/dataplane/features/corpus/index.ts","packages/mcp-server/src/dataplane/features/corpus/jobs-migration.ts","packages/mcp-server/src/dataplane/features/corpus/refusal-rescan.ts","packages/mcp-server/src/dataplane/features/corpus/regression-root.ts","packages/mcp-server/src/dataplane/features/corpus/skip-sync.ts"]} -->
# packages/mcp-server/src/dataplane/features/corpus

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the durable dataplane records for corpus integrity, removal, search quality, provenance, refresh, and embedding maintenance in CF-CORPUS-01 through CF-CORPUS-17, plus their shared host abstraction and test fakes.

## Interface

`packages/mcp-server/src/dataplane/features/corpus/index.ts` exports `CORPUS_MODULES`, aggregating the feature modules from `drift-extract.ts`, `deletes.ts`, `refusal-rescan.ts`, `digest-gap.ts`, `dispute-neardup.ts`, `skip-sync.ts`, `regression-root.ts`, and `jobs-migration.ts`. It re-exports `CorpusHost` from `host.ts`, and the server-facing helpers `oweDelete`, `adjustFeedback`, `demotedCopies`, `recordReport`, `driftBaseline`, `afterIngest`, `gateIngest`, `notePlan`, and `acceptRefresh`. `host.ts` also exports `hostOf`, `groupByRepo`, `NO_CORPUS`, `Path`, `Note`, `Rules`, `short`, `docKey`, `grantedTo`, `operatorOnly`, and `activeRow`, used across the corpus features. `hooks.ts` exports `PlanReport`, `PathRef`, and `Gate` beside `notePlan`, `gateIngest`, and `afterIngest`. `corpus.testkit.ts` exports `OPERATOR`, `OMP`, `CURSOR`, `REPO`, `START`, `Corpus`, `world`, `event`, `read`, `list`, `record`, and `sha256Hex` for feature tests.

## Contracts

When `hostOf(context)` returns `null`, most sweeps throw `NO_CORPUS`, guards return `NO_CORPUS`, and exported ranking or ingest helpers return empty, unchanged, or skipped results rather than inventing corpus state. Operator-only actions are gated by `operatorOnly`; repository-scoped surface actions use `grantedTo` or substrate scope checks in the files that define them. Deterministic keys are built with `short`, `docKey`, and feature-specific key helpers over repo, path, hash, verdict, dataset, commit, or model fields.

Delete debt in `deletes.ts` moves `owed -> deleting -> cleared`, retries back to `owed` with incremented `attempts`, gives up at `DEBT_ATTEMPTS = 5`, and leaves debt unchanged when the plane lookup is `unknown`. Bulk removal holds use `HOLD_COUNT = 25` and `HOLD_SHARE = 0.25`; approval requires the held rows to be unchanged, and application lapses the hold if a tombstone reports `changed`. Digest obligations in `digest-gap.ts` close only when a newer digest sequence exists and was not built from an older claimed checkout, with claim leases and `DIGEST_DEADLINE_SECONDS = 86_400` driving lapse and expiry. Gap closure requires a verification score at or above `host.retrievals.gapScore()`; a non-answering search moves nothing. Extraction repair in `drift-extract.ts` caps attempts at `3`, audits slices of `25`, stops the audit slice loop on an `unknown` probe, and re-checks the active hash after probing. Disputes reject self-ruling, near-duplicate creation requires both documents active at the named hashes with readable stored text, and `demotedCopies` returns only the non-canonical member of `duplicate` pairs whose rows are still current. Refresh jobs in `jobs-migration.ts` allow one running job per dataset under lock, use `ATTEMPTS = 3` and a 900-second lease, and supersede other queued jobs for the same dataset. Embedding migration processes batches of `32`, at most `50` batches per run, pauses on embed failure or model mismatch, and counts a document only when `save` succeeds for the recorded content hash. Rescan in `refusal-rescan.ts` caps listed matches at `1000` and `200_000` serialized bytes, treats a changed ruleset digest as `changed`, and requires matched documents to be inactive or confirmed absent from the plane before remediation. Root records in `regression-root.ts` are created only from a settled manifest: not while `writing()`, not when leaves are truncated or empty, and confirmation requires a server-written ledger event carrying the same root and repository digest.

## Connections

The features depend on the dataplane engine in `packages/mcp-server/src/dataplane/features/engine/types.ts` through `feature`, `creation`, `action`, `query`, `walkRecords`, `walkLedger`, and `writerOf`, and on shared validation helpers from `packages/mcp-server/src/dataplane/features/core/shared.ts`. `host.ts` depends on `CorpusStore`, `ManifestRow`, `LightragBulkPlane`, yield verdicts, gap rows, repository authorization, and the substrate surface for `corpusHost()`. Feature files also use catalogue types from `packages/mcp-server/src/dataplane/catalogue/corpus.ts`, corpus constants and helpers from `@​substrate/corpus`, and substrate calls for near-duplicate comparison, scoped repository refusal, latest docs versions, ledger emission, and corpus anchoring. `hooks.ts` connects ingest and plan paths to deletes, drift, refusal, regression, and skip records. `corpus.testkit.ts` depends on corpus test fakes, the engine test harness, and stubbed substrate services.

## Review notes

Check state transitions against their `from` lists, roles, guards, events, and data resets, especially replay paths such as `reopen`, `rehold`, `retrigger`, and `re propose`-style returns to work. Verify every asynchronous guard re-reads the active row or plane state after awaits where the code already does so, because several flows depend on hash revalidation after probes, tombstones, embeds, or ledger writes. Review key construction for ordering and collision behaviour: sorted hold rows, ordered near-duplicate members, prefixed drift/refusal/skip/dispute keys, and root keys by manifest version. Confirm caps and sweep periods remain aligned with the constants in each file, and check `null` host, `unknown` plane, truncated store reads, and replayed creates as separate cases. In `hooks.ts`, treat `attempt` as a swallowing boundary that logs a truncated message to stderr and continues; changes there alter whether bookkeeping failures can affect ingest. In `corpus.testkit.ts`, compare fake plane, store, probe, embedding, refresh, and tombstone behaviour against the `CorpusHost` contract before relying on a test result.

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
