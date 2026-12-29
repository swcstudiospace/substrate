<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/51)","sourcesHash":"0ef74daa5003797469546183544039dfc2739546b0bd59e4f298ca44d4b90640","sourceSha":"828a225425c2bb0df7d70f8c86053a8c2b027e0c","sources":["packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts","packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-resident-run.ts","packages/mcp-server/src/delta-resident.ts","packages/mcp-server/src/delta-rooms.test-support.ts"]} -->
# packages/mcp-server/src (10/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides durable cross-repository branch fan-out, cross-resource consistency commands, data-plane routing and endpoint classification, a shared read deadline, and the Delta room/huddle resident.

Interface

- `packages/mcp-server/src/cross-repo-ops.ts` exports `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, `crossRepoFanoutReply`, `crossRepoStatusReply`, and `crossRepoCompensateReply`, plus the `CrossRepoStore` port, operation/step/status/detail types, and `CROSS_REPO_MAX_REPOS`. The reply functions call the core functions after body/key validation and map refusals to HTTP statuses.
- `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore`, implementing `create`, `load`, `moveStep`, and `setStatus`. `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `crossRepoStoreContract` and `StoreHarness` for adapter tests.
- `packages/mcp-server/src/cross-resource-run.ts` exports `parseConsistencyArgs`, `cursorFilePorts`, `runConsistency`, `openStores`, `ConsistencyStores`, `BackfillRequest`, `ConsistencyArgs`, `PARITY_SAMPLE_DEFAULT`, and `PARITY_SAMPLE_MAX`; as a script it dispatches `verify`, `triple`, `parity`, `forget`, and `backfill`.
- `packages/mcp-server/src/dataplane-router.ts` exports `routeDataClass`, `routeRecall`, `skippedForOutage`, `placeRoute`, `placementProblem`, and `isCloudStore`, with `DATA_CLASSES`, `TODAY`, `CLOUD_STORES`, `RECALL_STORES`, and `PLACEMENT`.
- `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`; `packages/mcp-server/src/db-endpoints.ts` exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`; `packages/mcp-server/src/deadline.ts` exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`.
- `packages/mcp-server/src/delta-resident.ts` exports `parseDeltaResidentSettings`, `noticeJob`, `emptyState`, `fileStateStore`, `createDeltaResident`, and `runResident`, plus resident constants; `packages/mcp-server/src/delta-resident-run.ts` wires signals and process exit to `runResident`. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`, `Call`, and `FakeThread`.

Contracts

- Fan-out requests require 2–16 distinct canonical `owner/name` repositories, validated key/branch/base patterns, and exact body fields. A stored key with a different `fingerprintOf` result returns `key-reused`; an existing matching operation is driven without replanning.
- Steps move `pending`→`applying` before `update-ref`, then settle from the read-back `refs/heads/<​branch>` value. Creation uses the planned SHA with a zero old value of matching width; undo uses compare-and-delete with the planned SHA. `adopted` steps are parked by undo, unreadable/moved refs become `failed` or `parked` details, and terminal `done`/`rolled-back` operations return without git calls in `drive`; `rolled-back` does the same in `compensate`.
- `PgCrossRepoStore.create` inserts operation and steps in one transaction with `on conflict do nothing`; `moveStep` updates only rows whose state matches `from`; `setStatus` throws when no operation row updates. Row status/state/detail values outside the exported closed sets throw during load.
- `crossRepoStatus` returns `null` for malformed keys, missing operations, or when any step repository fails session or surface checks. `compensateBranchFanout` returns `operator-required` before reading the store when `isOperator` is false.
- Routing is pure: disabled routing returns `TODAY`; `routeDataClass` prepends only a candidate whose state is `ok`; `placeRoute` filters to non-cloud local fallbacks, narrows caller policy to the `PLACEMENT` ceiling, and prepends only `ok` cloud stores allowed for the access type.
- `classifyEndpoint` throws for `hindsight`/`lightrag` when the URL is null or yields no host/port target; otherwise unset/unparseable targets return `direct`, loopback is checked before proxy/cloud handling, and cloud matching returns `cloud-tls` only when `requiresTls` holds. `sharedDeadline` with `budgetMs <​= 0` returns the read unchanged; otherwise it races reads against one timer and clears it via `clear`.
- The resident validates settings before constructing clients, requires exact server notice wording in `noticeJob`, moves a job from `pending` to `handled` before running its turn, and persists state by writing a temporary file then renaming it.

Connections

- `packages/mcp-server/src/cross-repo-ops.ts` depends on `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/repo-allowlist.ts`, `packages/mcp-server/src/repo-executor.ts`, `packages/mcp-server/src/repo-scope.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/cross-repo-store.ts` depends on that port and `packages/mcp-server/src/worktree-registry.ts`.
- `packages/mcp-server/src/cross-resource-run.ts` depends on config, ledger/index stores, Greptime/Timescale clients, lakehouse opening, and `packages/mcp-server/src/fabric/backfill.ts`, `packages/mcp-server/src/fabric/consistency-events.ts`, `packages/mcp-server/src/fabric/consistency-live.ts`, `packages/mcp-server/src/fabric/manifest.ts`, and `packages/mcp-server/src/fabric/presence.ts`, plus several `packages/mcp-server/src/planes/` modules.
- `packages/mcp-server/src/dataplane-router.ts` depends only on types from `packages/mcp-server/src/fabric/status.ts`. `packages/mcp-server/src/delta-resident.ts` depends on `packages/mcp-server/src/delta-rooms.ts`, room/guest/scope helpers, and `packages/cli/src/capsule.ts`, `packages/cli/src/steer/binding-record.ts`, `packages/cli/src/steer/client.ts`, `packages/cli/src/token.ts`, and `packages/cli/src/worktree/deps.ts`.

Review notes

- Check every new step state/detail against `drive`, `compensate`, `applyStep`, `undoStep`, the store contract in `packages/mcp-server/src/cross-repo-store.testkit.ts`, and the closed-set readers in `packages/mcp-server/src/cross-repo-store.ts`.
- Check gating order: allowlist/session, registry, and surface authorization must still precede store writes and git calls, including status visibility and compensation.
- Check fingerprint canonicalisation, planned-SHA reuse on retry, `KeyedLock` release on throw, and that parked/adopted/moved refs are never deleted.
- Check router changes against `TODAY`, `PLACEMENT` ceilings, authoritative classes, and duplicate/local-fallback handling; check endpoint changes against raw-authority, multi-host, redirect, TLS-override, and default-port cases.
- Check resident changes for pending/handled persistence, wake-source filtering, per-day and per-huddle counters, session binding recovery, and the fake's producer sequence behaviour in `packages/mcp-server/src/delta-rooms.test-support.ts`.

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
