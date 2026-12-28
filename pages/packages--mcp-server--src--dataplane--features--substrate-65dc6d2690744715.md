<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/substrate","sourcesHash":"c3ae3e1b3c6bde94c656b8d3b8a162341e5e59b960b208ec11c7e8f2bde733bf","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/substrate/authority.ts","packages/mcp-server/src/dataplane/features/substrate/backfill.ts","packages/mcp-server/src/dataplane/features/substrate/calls.ts","packages/mcp-server/src/dataplane/features/substrate/completeness.ts","packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts","packages/mcp-server/src/dataplane/features/substrate/flags.ts","packages/mcp-server/src/dataplane/features/substrate/index.ts","packages/mcp-server/src/dataplane/features/substrate/release.ts","packages/mcp-server/src/dataplane/features/substrate/shared.ts","packages/mcp-server/src/dataplane/features/substrate/testkit.ts","packages/mcp-server/src/dataplane/features/substrate/tools.ts"]} -->
# packages/mcp-server/src/dataplane/features/substrate

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory implements the substrate features CF-SUBSTRATE-01 to CF-SUBSTRATE-12 as stateful feature modules with guards, actions, queries, and periodic sweeps.

## Interface

`packages/mcp-server/src/dataplane/features/substrate/index.ts` exports `SUBSTRATE_MODULES`, aggregating modules from `authority.ts`, `flags.ts`, `tools.ts`, `calls.ts`, `derived-queue.ts`, `release.ts`, `backfill.ts`, and `completeness.ts`, and re-exports `runBackfill`, `openBudget`, `runIdempotent`, `composeWithCompleteness`, `drainDerivedWrites`, `enqueueDerivedWrite`, `effectiveEnforcement`, `negotiateContract`, and `quarantineFor`. `authority.ts` exports `AUTHORITY_MODULE` and `observeWriters`; `backfill.ts` exports `backfillModule`, `SegmentData`, `LatencyProbe`, and `runBackfill`; `calls.ts` exports `claimModule`, `CLAIM_MODULE`, `deadlineModule`, `RequestBudget`, `runIdempotent`, and `openBudget`. `completeness.ts` exports `COMPLETENESS_MODULE` and `composeWithCompleteness`; `derived-queue.ts` exports `derivedQueueModule`, `enqueueDerivedWrite`, and `drainDerivedWrites`; `flags.ts` exports `flagFingerprintModule`, `PROMOTION_MODULE`, `fingerprint`, `comparisonSession`, and `effectiveEnforcement`. `release.ts` exports `releaseModule`, `readBootIdentity`, and `MIGRATION_MODULE`; `tools.ts` exports `QUARANTINE_MODULE`, `CONTRACT_MODULE`, `contractHash`, `incompatibilities`, `negotiateContract`, and `quarantineFor`; `shared.ts` exports `ident`, `sha256Hex`, `noInput`, `sha256`, `canonical`, `listByPrefix`, and `ledgerAnswers`. `testkit.ts` exports test actors, `clock`, `fakeSql`, `ledgerEvent`, `recordingSubstrate`, and `named`.

## Contracts

`authority.ts` allows `verify` from `DECLARED` only when observed writers contain the declared writer and no other writer; `violate` requires another writer, `redeclare` requires none, and writers are truncated to 120 chars. `backfill.ts` rejects creation when `cursor >= end` or an unfinished segment exists; `acquire` increments `fence`, `pause`/`resume`/`advance`/`finish` reject a stale fence, and `advance`/`finish` also check lease expiry and end position. `calls.ts` rejects a claim whose `argsSha256` differs, a settle with a mismatched token, and expiry before `expiresAt`; expiry also returns a refusal string while a live-process holder may exist. `RequestBudget` returns `not_started`/`not_performed` at zero remaining time and maps write timeouts to `unknown` with `replayable: true`. `completeness.ts` requires exactly one outcome per consulted plane, `complete` only when all are `ok`, and `partial` only when at least one is not. `derived-queue.ts` bounds queued items per target, increments `attempts` on `take`, and requires matching `worker` and `attempt` for `deliver`, `requeue`, and `exhaust`. `flags.ts` caps comparison reads at 50,000 events and returns null on excess; promotion requires registered flags, minimum comparisons, and mismatch/error rates within limits. `release.ts` requires a registered release and matching lockfile for `attest`; `contract` in the same file blocks while any running host is below `minReaderRelease`. `tools.ts` refuses quarantine for names matching the heartbeat/release pattern, and contract creation rejects an older version or an incompatible same-version change.

## Connections

All feature files depend on `../../engine/types.ts` for `feature`, `creation`, `action`, `query`, and record traversal, and on `../../catalogue/substrate.ts` types. `shared.ts` uses `node:crypto` and `zod`; `calls.ts` and `completeness.ts` use `../../../fabric/gather.ts`; `flags.ts` uses `../../../flag-registry.ts`; `release.ts` uses `node:fs`, `node:path`, `node:os`, and `Bun.spawnSync`. Runtime paths read `deps.sql`, `deps.now()`, `walkLedger`, feature storage, and `deps.substrate.emit`.

## Review notes

Check key formats and prefix scans in `shared.ts` `listByPrefix`, `authority.ts` `currentManifest`, `flags.ts` `latestPerHost`, and `release.ts` `runningHosts`, since each keeps only the newest record per dataset, host, or flag. Check every guard that calls `observeWriters`, `secondWriters`, `comparisonsIn`, `tripReason`, `callsSince`, or `schemaState` twice or in both guard and data functions. Check sweep intervals and state filters, replay handling via `replayed`, fallback behaviour when `deps.sql` is null or store calls throw, and any change to identifier regexes, hash inputs, fence increments, lease calculations, or result-size limits.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/hooks/substrate.ts`
- `packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts`

## Files

- `packages/mcp-server/src/dataplane/features/substrate/authority.ts`
- `packages/mcp-server/src/dataplane/features/substrate/backfill.ts`
- `packages/mcp-server/src/dataplane/features/substrate/calls.ts`
- `packages/mcp-server/src/dataplane/features/substrate/completeness.ts`
- `packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts`
- `packages/mcp-server/src/dataplane/features/substrate/flags.ts`
- `packages/mcp-server/src/dataplane/features/substrate/index.ts`
- `packages/mcp-server/src/dataplane/features/substrate/release.ts`
- `packages/mcp-server/src/dataplane/features/substrate/shared.ts`
- `packages/mcp-server/src/dataplane/features/substrate/testkit.ts`
- `packages/mcp-server/src/dataplane/features/substrate/tools.ts`
