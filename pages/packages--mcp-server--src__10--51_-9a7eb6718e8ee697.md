<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/51)","sourcesHash":"b90ff8b95aff75ccaccfa32c586d489698f7e662c735a60282fbaf00f6007fbc","sourceSha":"ae0d41d6da40716a0d9a885f6724078f8bd88e9c","sources":["packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts","packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-resident-run.ts","packages/mcp-server/src/delta-resident.ts","packages/mcp-server/src/delta-rooms.test-support.ts"]} -->
# packages/mcp-server/src (10/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice implements cross-repository branch fan-out with durable compensation, operator consistency checks, data-plane routing, endpoint and dataset classification, shared deadlines, and the Delta room resident.

## Interface

- `packages/mcp-server/src/cross-repo-ops.ts` exports `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, and reply wrappers `crossRepoFanoutReply`, `crossRepoStatusReply`, `crossRepoCompensateReply`. It also defines `CrossRepoStore`, `CrossRepoDeps`, operation/step types, closed state/status/detail sets, and `CROSS_REPO_MAX_REPOS`.
- `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore`; `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `crossRepoStoreContract` and `StoreHarness` for adapter tests.
- `packages/mcp-server/src/cross-resource-run.ts` is an executable and exports `parseConsistencyArgs`, `cursorFilePorts`, `runConsistency`, `openStores`, `PARITY_SAMPLE_DEFAULT`, and `PARITY_SAMPLE_MAX`.
- `packages/mcp-server/src/dataplane-router.ts` exports `routeDataClass`, `routeRecall`, `skippedForOutage`, `placeRoute`, `placementProblem`, `isCloudStore`, plus `DATA_CLASSES`, `TODAY`, `CLOUD_STORES`, `RECALL_STORES`, and `PLACEMENT`.
- `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`; `packages/mcp-server/src/db-endpoints.ts` exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`; `packages/mcp-server/src/deadline.ts` exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`.
- `packages/mcp-server/src/delta-resident.ts` exports `parseDeltaResidentSettings`, `noticeJob`, `emptyState`, `fileStateStore`, `createDeltaResident`, and `runResident`; `packages/mcp-server/src/delta-resident-run.ts` wires signals and exit code; `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta` and `createParseRefusal` for tests.

## Contracts

- Fan-out requests require 2–16 distinct canonical repositories, validated key/branch/base patterns, and exact body fields. New operations resolve each base once to `plannedSha`; retries reuse stored steps. A stored fingerprint mismatch returns `key-reused`. Per-key `KeyedLock` serializes drivers in-process, and store transitions use caller-named `from` states.
- Apply records `applying` before `update-ref <​ref> <​planned> <​zero-width-zero>`, then re-reads the ref: matching SHA becomes `applied` (`adopted` only for resumed `applying` steps or non-zero create with matching ref), other/missing/unreadable values become `failed` or `parked`. Undo requires `compensating`, deletes only `update-ref -d <​ref> <​planned>`, parks `adopted` and moved refs, and treats absent refs as `compensated`. `done` requires every step `applied`; otherwise status is `rolled-back` or `needs-attention` when any step is `parked`. Terminal `done`/`rolled-back` operations return without git calls.
- `crossRepoStatus` returns null for invalid keys, missing operations, or operations where any repository fails session or surface authorization. Compensation refuses non-operators before reading the store. Refusals map to 400, 403, 404, 409, or 422 in reply wrappers.
- `PgCrossRepoStore.create` inserts operation and steps in one transaction and returns the existing operation on key conflict. Row loading throws on non-text, non-timestamp, or out-of-set status/state/detail values. `setStatus` throws when no operation row updates.
- Consistency arguments reject unknown commands/options and unfinished periods before stores open; backfill `--apply` requires `--cursor`, and cursor files must match their scope. Endpoint classification checks Postgres redirects before loopback, cloud suffix/TLS before proxy allowlist, and throws for targetless `hindsight`/`lightrag` URLs. Routing only prepends candidate/cloud stores whose state is `ok`, never widens caller placement policies beyond `PLACEMENT`, and keeps a local final store. `sharedDeadline` with budget ≤0 returns reads unchanged; otherwise races them against one timer.
- Delta settings reject malformed repository entries, non-absolute CLI/home paths, leading-dash model/organization values, and out-of-range numeric settings. `noticeJob` requires an allowed non-guest author, non-guest graph, and exact reconstructed notice text. Jobs move from `pending` to `handled` before turn work; state saves use temporary-file rename.

## Connections

- `packages/mcp-server/src/cross-repo-ops.ts` depends on `scopeRepoId`, repo allowlist/executor/scope modules, `scopedGit`, and `Surface`. `packages/mcp-server/src/cross-repo-store.ts` depends on Bun `SQL` and `RunUnderGate`.
- `packages/mcp-server/src/cross-resource-run.ts` depends on config, Greptime, IndexStore, TimescaleLedger, lakehouse/Databend/plane clients, and fabric consistency/backfill modules. `packages/mcp-server/src/dataplane-router.ts` only imports fabric status types.
- `packages/mcp-server/src/delta-resident.ts` depends on Delta room helpers, steer client/binding records, capsule MCP, token and URL helpers, and room/huddle notice constructors.

## Review notes

- Check every new step state or detail against apply, undo, `drive`, and `compensate` dispatch, including `busy` handling after failed compare-and-set moves.
- Check fingerprint canonicalization, repository canonicalization, and visibility filtering together; changes can break retry deduplication or disclose operation existence.
- Check Postgres adapter behavior against `packages/mcp-server/src/cross-repo-store.testkit.ts`, especially index ordering, detail clearing, and missing-key errors.
- Check endpoint precedence and raw-authority parsing for multi-host, encoded, IPv6, redirected, and TLS-overridden URLs. Check router changes for authoritative classes and policy narrowing.
- Check Delta changes for handled-before-work persistence, per-day/huddle caps, session recovery, and prompt truncation; a change can duplicate posts or drop pending jobs.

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
