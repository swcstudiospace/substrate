<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/51)","sourcesHash":"bcfca9f3660948a4b578a513c4d442422b2fa3c748f6a0b812f1c8bf281a175c","sourceSha":"ceb5896fcad2156978584b1c4e0c616e6a84e527","sources":["packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts","packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-resident-run.ts","packages/mcp-server/src/delta-resident.ts","packages/mcp-server/src/delta-rooms.test-support.ts"]} -->
# packages/mcp-server/src (10/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements cross-repository branch fan-out, operator consistency checks, dataplane routing, endpoint classification, shared deadlines, stable dataset identities, and the Delta runner resident.

## Interface

`packages/mcp-server/src/cross-repo-ops.ts` exports `CROSS_REPO_MAX_REPOS`, step-state, status, and detail constants, request and operation types, the `CrossRepoStore` and `CrossRepoDeps` ports, and `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, plus `crossRepoFanoutReply`, `crossRepoStatusReply`, and `crossRepoCompensateReply`, which map outcomes to HTTP status and JSON bodies. `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore`; `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `crossRepoStoreContract` for store adapters. `packages/mcp-server/src/cross-resource-run.ts` exports `parseConsistencyArgs`, `cursorFilePorts`, `runConsistency`, and `openStores` for its `verify`, `triple`, `parity`, `forget`, and `backfill` commands. `packages/mcp-server/src/dataplane-router.ts` exports `TODAY`, `PLACEMENT`, `routeDataClass`, `routeRecall`, `skippedForOutage`, `placementProblem`, and `placeRoute`. `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`; `packages/mcp-server/src/db-endpoints.ts` exports endpoint parsers and `classifyEndpoint`; `packages/mcp-server/src/deadline.ts` exports `DeadlineError` and `sharedDeadline`. `packages/mcp-server/src/delta-resident.ts` exports `parseDeltaResidentSettings`, `noticeJob`, `fileStateStore`, `createDeltaResident`, and `runResident`; `packages/mcp-server/src/delta-resident-run.ts` executes `runResident`. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`.

## Contracts

In `packages/mcp-server/src/cross-repo-ops.ts`, parsing rejects malformed keys and fields, duplicate repositories after canonicalisation, and repository counts outside 2 to `CROSS_REPO_MAX_REPOS`. A changed fingerprint under a stored key returns `key-reused`; non-terminal operations advance steps in request order, record `applying` before git effects, read `refs/heads/<​branch>` afterwards, and set `done` only when every step is `applied`, otherwise `rolled-back` or `needs-attention`. Undo uses compare-and-delete against the planned SHA and does not delete adopted or moved refs. `CrossRepoStore.moveStep` is compare-and-set on named source states. `packages/mcp-server/src/cross-repo-store.ts` validates stored closed-set values by throwing on unknown status, state, or detail, and `setStatus` throws when no operation row was updated. `packages/mcp-server/src/cross-resource-run.ts` rejects unknown commands, stray options, unfinished periods, invalid samples, and `--apply` without a cursor before opening stores; mismatched cursor scope throws. `packages/mcp-server/src/dataplane-router.ts` is pure: routing prepends candidates only when enabled and `ok`, and `placeRoute` filters unknown, duplicate, and cloud stores from local fallbacks. `packages/mcp-server/src/db-endpoints.ts` throws for malformed allowlist or suffix entries and for targetless Hindsight or LightRAG endpoints. `packages/mcp-server/src/deadline.ts` treats non-positive budgets as pass-through and otherwise rejects losing reads with `DeadlineError` without cancelling the underlying promise. `packages/mcp-server/src/delta-resident.ts` validates runner settings, matches notices by exact regenerated wording and allowlisted authors, deduplicates handled directives, and enforces daily and per-huddle turn limits.

## Connections

`packages/mcp-server/src/cross-repo-ops.ts` depends on `scopeRepoId`, repo allowlist and scope checks, and `scopedGit` execution. `packages/mcp-server/src/cross-repo-store.ts` depends on Bun SQL, the operation types, and `RunUnderGate`. `packages/mcp-server/src/cross-resource-run.ts` wires config, Greptime, Databend, Iceberg, IndexStore, TimescaleLedger, ExtraPlanes, LightRAG, Hindsight, TEI, and consistency modules. `packages/mcp-server/src/dataplane-router.ts` depends only on fabric status types. `packages/mcp-server/src/delta-resident.ts` depends on Delta room helpers, steer client and binding records, capsule MCP, guest and surface checks, and Zod schemas.

## Review notes

When changing `packages/mcp-server/src/cross-repo-ops.ts`, check every step-state transition, retry adoption from `applying` or `compensating`, refusal ordering before store or git effects, lock release, and visibility filtering in status reads. For store changes, run the contract in `packages/mcp-server/src/cross-repo-store.testkit.ts` against both adapters and check transactional creation. For routing and endpoint changes, test boundary values, unknown states, cloud fallbacks, redirect and multi-host URLs, TLS overrides, and report-only planes. For the resident, check pending-job persistence across restarts, exact notice matching, guest exclusion, turn accounting, and abort behaviour.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/cross-repo-ops.ts`
- `packages/mcp-server/src/cross-repo-store.testkit.ts`
- `packages/mcp-server/src/cross-repo-store.ts`
- `packages/mcp-server/src/cross-resource-run.ts`
- `packages/mcp-server/src/dataplane-router.ts`
- `packages/mcp-server/src/dataset-identity.ts`
- `packages/mcp-server/src/db-endpoints.ts`
- `packages/mcp-server/src/deadline.ts`
- `packages/mcp-server/src/delta-resident-run.ts`
- `packages/mcp-server/src/delta-resident.ts`
- `packages/mcp-server/src/delta-rooms.test-support.ts`
