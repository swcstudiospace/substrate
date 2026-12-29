<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/51)","sourcesHash":"f9d2ad389f00b12e55de6aedfa30419d43c9a8233b1687e1442d7da93c9c363f","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts","packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-resident-run.ts","packages/mcp-server/src/delta-resident.ts","packages/mcp-server/src/delta-rooms.test-support.ts"]} -->
# packages/mcp-server/src (10/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements durable cross-repository branch fan-out alongside data-plane routing, endpoint classification, shared deadlines, cross-resource consistency checks, and the Delta room resident.

## Interface

- `packages/mcp-server/src/cross-repo-ops.ts` exports `CROSS_REPO_MAX_REPOS`, `CROSS_REPO_STEP_STATES`, `CROSS_REPO_STATUSES`, `CROSS_REPO_DETAILS`, the request/operation/store/deps types, `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, and the reply builders `crossRepoFanoutReply`, `crossRepoStatusReply`, `crossRepoCompensateReply`; the reply builders call the corresponding operation functions.
- `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore`, which implements the `CrossRepoStore` port from `packages/mcp-server/src/cross-repo-ops.ts`.
- `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `StoreHarness` and `crossRepoStoreContract`, which registers `bun:test` cases against any supplied store.
- `packages/mcp-server/src/cross-resource-run.ts` exports `PARITY_SAMPLE_DEFAULT`, `PARITY_SAMPLE_MAX`, `BackfillRequest`, `ConsistencyArgs`, `parseConsistencyArgs`, `cursorFilePorts`, `ConsistencyStores`, `runConsistency`, and `openStores`; its `import.meta.main` guard runs `main`.
- `packages/mcp-server/src/dataplane-router.ts` exports `DATA_CLASSES`, `CLOUD_STORES`, `TODAY`, `routeDataClass`, `RECALL_STORES`, `routeRecall`, `skippedForOutage`, `PLACEMENT`, `placementProblem`, `isCloudStore`, and `placeRoute`.
- `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`.
- `packages/mcp-server/src/db-endpoints.ts` exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`.
- `packages/mcp-server/src/deadline.ts` exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`.
- `packages/mcp-server/src/delta-resident.ts` exports `DELTA_SURFACE`, `ANCHOR_SOURCE`, `HUDDLE_TURNS_PER_RESIDENT`, `HANDLED_MAX`, `parseDeltaResidentSettings`, `noticeJob`, `emptyState`, `fileStateStore`, `createDeltaResident`, and `runResident`; `packages/mcp-server/src/delta-resident-run.ts` is its executable entry with no exports shown.
- `packages/mcp-server/src/delta-rooms.test-support.ts` exports `Call`, `FakeThread`, and `fakeDelta`.

## Contracts

- `packages/mcp-server/src/cross-repo-ops.ts` rejects requests unless the key matches its pattern, branch/base match `NAME_PATTERN`, and repos count is 2 to `CROSS_REPO_MAX_REPOS` with no duplicate canonical repo; `fingerprintOf` sorts repos before SHA-256 hashing, and a stored fingerprint mismatch returns `key-reused`. Steps move only via the store compare-and-set; forward drive stops at the first non-`applied` step, terminal `done`/`rolled-back` operations return without git calls, and parked steps force `needs-attention`. Create uses `update-ref` with a zero old value, undo uses compare-and-delete against `plannedSha`, and `detail === "adopted"` steps are parked rather than deleted.
- `packages/mcp-server/src/cross-repo-store.ts` inserts operation and steps in one transaction, returns the existing operation on key conflict, moves a step only when its current state is in `from`, throws when `setStatus` updates no row, and throws on non-text, non-timestamp, or out-of-set row values. `packages/mcp-server/src/cross-repo-store.testkit.ts` encodes the same expectations for any adapter.
- `packages/mcp-server/src/dataplane-router.ts` returns `TODAY` unchanged when disabled, authoritative, or without an `ok` candidate; `placeRoute` keeps a non-empty local tail, and a caller policy can narrow but not widen the `PLACEMENT` ceiling.
- `packages/mcp-server/src/db-endpoints.ts` throws on malformed allowlist or suffix entries; `classifyEndpoint` checks loopback before cloud/proxy except under Postgres host redirection, and throws for `hindsight`/`lightrag` URLs with no classifiable target.
- `packages/mcp-server/src/deadline.ts` passes reads through when `budgetMs <​= 0`; otherwise `race` rejects with `DeadlineError` after the budget and `clear` clears the timer.
- `packages/mcp-server/src/cross-resource-run.ts` refuses unknown commands, stray options, unfinished periods, out-of-range samples, and `--apply` without `--cursor`; a cursor whose scope differs throws.
- `packages/mcp-server/src/delta-resident.ts` requires exact server notice wording in `noticeJob`, caps handled ids at `HANDLED_MAX`, enforces daily and per-huddle turn limits in `runJob`, and treats a missing state file as empty while parse/read errors propagate.

## Connections

- `packages/mcp-server/src/cross-repo-ops.ts` depends on `event.ts`, `repo-allowlist.ts`, `repo-executor.ts`, `repo-scope.ts`, and `types.ts`; `packages/mcp-server/src/cross-repo-store.ts` depends on it and on `worktree-registry.ts`.
- `packages/mcp-server/src/cross-resource-run.ts` depends on config, fabric consistency/backfill modules, plane clients, `IndexStore`, `TimescaleLedger`, and `GreptimeClient`.
- `packages/mcp-server/src/dataplane-router.ts` depends only on `fabric/status.ts` types; `packages/mcp-server/src/dataset-identity.ts` and `packages/mcp-server/src/deadline.ts` have no local imports shown.
- `packages/mcp-server/src/delta-resident.ts` depends on `delta-rooms.ts`, `room-wake.ts`, `guest-tenants.ts`, `repo-scope.ts`, and CLI modules under `packages/cli/src`.

## Review notes

- Check any change to state names, `CROSS_REPO_DETAILS`, or refusal reasons against `packages/mcp-server/src/cross-repo-store.ts` closed-set reads and `packages/mcp-server/src/cross-repo-store.testkit.ts` cases.
- Check fan-out changes for lock scope, resumed `applying`/`compensating` handling, and ref re-reads after each git call.
- Check routing and endpoint changes for fallback order and for cases where a URL parses differently in raw authority versus `URL`.
- Check resident changes for state save ordering around `handled`, `pending`, and turn counters.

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
