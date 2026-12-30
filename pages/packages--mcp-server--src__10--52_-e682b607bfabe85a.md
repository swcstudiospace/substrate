<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/52)","sourcesHash":"5aa0f41be5aa272b655fcb368a3cd8c2210c90a3c608ce1286dc823916d78303","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts","packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-resident-run.ts","packages/mcp-server/src/delta-resident.ts","packages/mcp-server/src/delta-rooms.test-support.ts"]} -->
# packages/mcp-server/src (10/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements durable cross-repository branch fan-out, cross-store consistency CLI checks, data-plane routing and endpoint classification, shared read deadlines, stable dataset identities, and the Delta runner resident.

## Interface

`packages/mcp-server/src/cross-repo-ops.ts` exports `CROSS_REPO_MAX_REPOS`, `CROSS_REPO_STEP_STATES`, `CROSS_REPO_STATUSES`, `CROSS_REPO_DETAILS`, request/operation/step/store types, `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, and the reply builders `crossRepoFanoutReply`, `crossRepoStatusReply`, `crossRepoCompensateReply` for HTTP/MCP callers. `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore` implementing `CrossRepoStore`; `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `crossRepoStoreContract` and `StoreHarness` for adapter tests. `packages/mcp-server/src/cross-resource-run.ts` exports `PARITY_SAMPLE_DEFAULT`, `PARITY_SAMPLE_MAX`, `BackfillRequest`, `ConsistencyArgs`, `parseConsistencyArgs`, `cursorFilePorts`, `ConsistencyStores`, `runConsistency`, and `openStores`, and runs `main` only as entrypoint. `packages/mcp-server/src/dataplane-router.ts` exports `DATA_CLASSES`, `TODAY`, `RECALL_STORES`, `PLACEMENT`, `routeDataClass`, `routeRecall`, `skippedForOutage`, `placementProblem`, `isCloudStore`, and `placeRoute`. `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`. `packages/mcp-server/src/db-endpoints.ts` exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`. `packages/mcp-server/src/deadline.ts` exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`. `packages/mcp-server/src/delta-resident.ts` exports resident constants, `parseDeltaResidentSettings`, `noticeJob`, `fileStateStore`, `createTurns`, `createDeltaResident`, `runResident`, and `runProbe`; `packages/mcp-server/src/delta-resident-run.ts` is its executable wrapper. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `createParseRefusal` and `fakeDelta` for tests.

## Contracts

Cross-repo steps move only by compare-and-set through `CrossRepoStore.moveStep`; `applyStep` records `applying` before the create git call and then settles from the post-call ref read, adopting only a resumed `applying` step or a created ref at `plannedSha`, never overwriting another value. `undoStep` and `compensate` delete only `refs/heads/<​branch>` still at `plannedSha`, park adopted or moved refs, and leave an `applying` step parked as `apply-unknown` during compensation. `drive` returns `done` only when every step is `applied`, otherwise rolls back newest-first and returns `rolled-back` only when nothing is parked, else `needs-attention`; terminal `done`/`rolled-back` operations are returned without git calls. Requests are rejected before store writes or git effects for malformed key/branch/repos, duplicate repos, ungranted or unregistered repos, fingerprint mismatch under a reused key, unresolved bases, invalid branch format, non-operator compensation, or unknown compensation keys. `PgCrossRepoStore.create` inserts operation and steps in one transaction with `on conflict do nothing`, and row reads throw on non-text, non-timestamp, or out-of-set status/state/detail values. Routing in `packages/mcp-server/src/dataplane-router.ts` is pure: candidates are prepended only when the matching plane/cloud state is `ok`, local stores are deduplicated and retained, `placeRoute` narrows caller policies to the `PLACEMENT` ceiling, and authoritative classes remain local. `classifyEndpoint` returns `loopback`, `proxy`, `cloud-tls`, or `direct`, throws for unclassifiable `hindsight`/`lightrag` targets, and throws in `parseProxyAllow`/`parseCloudSuffixes` for malformed entries. `sharedDeadline` with `budgetMs <​= 0` returns the read unchanged; otherwise races reads against one timer and `clear` cancels it. Delta notices start turns only when `noticeJob` exactly reconstructs the expected room or huddle wording, the author is allowlisted, and the graph is not guest-owned; `fileStateStore` throws on unreadable or unparsable state except missing file, which yields empty state.

## Connections

`packages/mcp-server/src/cross-repo-ops.ts` depends on `scopeRepoId` from `packages/mcp-server/src/event.ts`, allowlist and scope checks from `packages/mcp-server/src/repo-allowlist.ts`, `packages/mcp-server/src/repo-scope.ts`, and `scopedGit`/`defaultScopedGitRunner` from `packages/mcp-server/src/repo-executor.ts`; its store adapters are the Postgres implementation here and an in-memory adapter referenced but not shown. `packages/mcp-server/src/cross-repo-store.ts` uses Bun `SQL` and `RunUnderGate` from `packages/mcp-server/src/worktree-registry.ts`. `packages/mcp-server/src/cross-resource-run.ts` wires config, ledger/index stores, Greptime, lakehouse, planes, consistency/fabric helpers, and redaction. `packages/mcp-server/src/delta-resident.ts` depends on Delta room helpers, steer client/binding records, token/url helpers under `packages/cli/src`, MCP capsule calls, and zod schemas. `packages/mcp-server/src/dataplane-router.ts` depends only on plane-state types from `packages/mcp-server/src/fabric/status.ts`; the other utility files shown use Node/Bun built-ins.

## Review notes

Check any change to step-state transitions against all `applying`, `compensating`, `parked`, and adopted-ref paths, including crash-resume and `busy` re-reads. Verify refusals still occur before `store.create`, git calls, or status reads that would reveal an operation. When routing or placement changes, test router-off, plane-not-ok, write access, narrowed caller policies, and empty/all-cloud incoming routes. For endpoint classification, cover multi-host Postgres authorities, `host`/`hostaddr` redirects, TLS overrides, and suffix boundary matches. For Delta changes, check duplicate directive handling, pending-job persistence before mark-read, daily/huddle caps, and that prompts cap quoted history before posting.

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
