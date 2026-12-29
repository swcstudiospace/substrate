<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/51)","sourcesHash":"5aa0f41be5aa272b655fcb368a3cd8c2210c90a3c608ce1286dc823916d78303","sourceSha":"ee95de59e7da90912375654a543bcf9520470d44","sources":["packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts","packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-resident-run.ts","packages/mcp-server/src/delta-resident.ts","packages/mcp-server/src/delta-rooms.test-support.ts"]} -->
# packages/mcp-server/src (10/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides durable cross-repository branch fan-out, data-plane routing and endpoint classification, shared deadlines, cross-resource consistency checks, and the Delta room resident.

## Interface

`packages/mcp-server/src/cross-repo-ops.ts` exports `CROSS_REPO_MAX_REPOS`, `CROSS_REPO_STEP_STATES`, `CROSS_REPO_STATUSES`, `CROSS_REPO_DETAILS`, types `BranchFanoutRepo`, `BranchFanoutRequest`, `CrossRepoStep`, `CrossRepoOperation`, `CrossRepoStore`, `CrossRepoDeps`, `CrossRepoOutcome`, and `CrossRepoReply`. It exports `parseBranchFanoutRequest`, `parseBranchFanoutBody`, and `fingerprintOf` for validation, `runBranchFanout`, `crossRepoStatus`, and `compensateBranchFanout` for operations, and `crossRepoFanoutReply`, `crossRepoStatusReply`, and `crossRepoCompensateReply` for HTTP or MCP replies; the replies call the parsers and operation functions. `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore`, implementing `CrossRepoStore`. `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `crossRepoStoreContract`, which registers shared store tests using a supplied harness.

`packages/mcp-server/src/cross-resource-run.ts` exports `PARITY_SAMPLE_DEFAULT`, `PARITY_SAMPLE_MAX`, `BackfillRequest`, `ConsistencyArgs`, `ConsistencyStores`, `parseConsistencyArgs`, `cursorFilePorts`, `runConsistency`, and `openStores`; its local `main` calls `parseConsistencyArgs`, `openStores`, and `runConsistency`. `packages/mcp-server/src/dataplane-router.ts` exports `DATA_CLASSES`, `TODAY`, `CLOUD_STORES`, `RECALL_STORES`, `PLACEMENT`, `routeDataClass`, `routeRecall`, `skippedForOutage`, `isCloudStore`, `placementProblem`, and `placeRoute`. `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`. `packages/mcp-server/src/db-endpoints.ts` exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`. `packages/mcp-server/src/deadline.ts` exports `DeadlineError` and `sharedDeadline`.

`packages/mcp-server/src/delta-resident.ts` exports `DELTA_SURFACE`, `ANCHOR_SOURCE`, `HUDDLE_TURNS_PER_RESIDENT`, `HANDLED_MAX`, `parseDeltaResidentSettings`, `noticeJob`, `emptyState`, `fileStateStore`, `createTurns`, `createDeltaResident`, `runResident`, and `runProbe`. `packages/mcp-server/src/delta-resident-run.ts` is the executable entry that calls `runResident` or `runProbe`. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `createParseRefusal` and `fakeDelta` for tests.

## Contracts

`packages/mcp-server/src/cross-repo-ops.ts` rejects keys, branches, bases, repository counts outside 2 to `CROSS_REPO_MAX_REPOS`, duplicate canonical repositories, and unexpected body fields. `fingerprintOf` sorts repositories by name before hashing branch, repository, and base with SHA-256; a stored fingerprint mismatch returns `key-reused`. `drive` returns `done` or `rolled-back` operations without further git calls, sets `done` only when every step is `applied`, and otherwise compensates in reverse order, setting `needs-attention` if any step is `parked`. `applyStep` moves `pending` to `applying` before git, reads the ref after the create, adopts only an `applying` step whose ref equals `plannedSha`, and creates with `update-ref <​ref> <​planned> <​zero-width null>`. `undoStep` parks `adopted` steps without deleting, moves to `compensating` before git, and deletes with `update-ref -d <​ref> <​planned>`. Responses map `request-invalid` to 400, `repo-not-granted` and `operator-required` to 403, `operation-not-found` to 404, `key-reused` to 409, and other refusals to 422.

`packages/mcp-server/src/cross-repo-store.ts` throws on non-text columns, unknown status, state or detail values, and non-timestamp values. Its `create` inserts operation and steps in one transaction with `on conflict (op_key) do nothing`; `moveStep` updates only rows whose state is in the supplied `from` list and returns whether exactly one row moved; `setStatus` throws unless exactly one operation row updates. `packages/mcp-server/src/cross-repo-store.testkit.ts` expects those behaviours, including stored detail replacement and false `moveStep` results for a missing index.

`packages/mcp-server/src/cross-resource-run.ts` refuses unknown commands, stray options, unfinished `--period` days, parity samples outside 1 to 500, invalid forget ids, invalid backfill ranges, and `--apply` without `--cursor`. `cursorFilePorts` throws when a parsed cursor scope differs and writes through a temporary file plus rename. `packages/mcp-server/src/dataplane-router.ts` returns `TODAY` when routing is disabled, returns `TODAY` for authoritative classes, prepends a candidate only when its state is `ok`, treats `degraded` recall stores as callable, and in `placeRoute` filters cloud stores by the `PLACEMENT` ceiling, narrows caller policies to that ceiling, and falls back to local `TODAY` stores when no local store remains.

`packages/mcp-server/src/db-endpoints.ts` throws from `parseProxyAllow` and `parseCloudSuffixes` on malformed entries, requires exactly one recognised TLS `sslmode` with no `ssl` or `tls` override and no Postgres host redirect for TLS classification, checks cloud endpoints before the proxy allowlist, and throws for `hindsight` or `lightrag` when the URL is null or has no host and port target. `packages/mcp-server/src/deadline.ts` returns the original promise when `budgetMs <​= 0`; otherwise `race` uses one timer and `clear` clears it.

`packages/mcp-server/src/delta-resident.ts` returns settings errors for malformed repositories, organisation, numeric bounds, CLI path, and runner home. `noticeJob` returns a job only when the author is allowed, is not `delta` or a guest, the graph has no guest owner, and the body exactly equals `roomNotice` or `huddleNotice`. `fileStateStore` returns empty state only for `ENOENT`, otherwise propagates read or parse failures, and saves by temporary file and rename. `createDeltaResident` moves a job from `pending` to `handled` and saves before starting work, enforces daily and per-huddle turn counts from stored state, and saves `pending` before marking a directive read.

## Connections

`packages/mcp-server/src/cross-repo-ops.ts` depends on `node:crypto`, `./event.ts`, `./repo-allowlist.ts`, `./repo-executor.ts`, `./repo-scope.ts`, and `./types.ts`. `packages/mcp-server/src/cross-repo-store.ts` depends on `bun` SQL types, the cross-repo types, and `./worktree-registry.ts`. `packages/mcp-server/src/cross-resource-run.ts` depends on Node filesystem and argument parsing, `bun`, `zod`, configuration, fabric consistency and backfill modules, plane clients, `IndexStore`, `TimescaleLedger`, and lakehouse opening. `packages/mcp-server/src/dataplane-router.ts` depends only on `./fabric/status.ts` types in the given source. `packages/mcp-server/src/db-endpoints.ts` and `packages/mcp-server/src/dataset-identity.ts` have no imports in the given source. `packages/mcp-server/src/delta-resident.ts` depends on Node crypto, filesystem, path and timers, `zod`, Delta room helpers, steer and binding-record code under `../../cli/src/`, token and substrate URL helpers, room wake helpers, and guest and surface checks.

## Review notes

Check changes to `packages/mcp-server/src/cross-repo-ops.ts` for parse-field coverage, canonical fingerprint inputs, per-key lock release, `moveStep` from-state lists, ref-read classification, adopted-step handling, terminal-status short circuits, and refusal-to-status mapping. Check `packages/mcp-server/src/cross-repo-store.ts` for transaction boundaries, `from.join("|")` state matching, closed-set row validation, and the shared cases in `packages/mcp-server/src/cross-repo-store.testkit.ts`. Check `packages/mcp-server/src/db-endpoints.ts` for raw authority hosts, Postgres query redirects, TLS mode spellings, suffix label boundaries, and canonical host forms. Check `packages/mcp-server/src/dataplane-router.ts` for `PLACEMENT` ceilings and duplicate removal, `packages/mcp-server/src/cross-resource-run.ts` for command-specific options and cursor scope strings, and `packages/mcp-server/src/delta-resident.ts` for exact notice text, state save ordering, session heartbeat branches, and turn-count updates.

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
