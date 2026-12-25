<!-- openwiki:v1 {"module":"packages/host/src (2/2)","sourcesHash":"ebfda72e6c11934cc1baf490ab4540226eb9ba2d5f6ab793bf7c7de85f037e58","sourceSha":"35649fef7135daea1f76b8cfbca8c43ad10fc8fe","sources":["packages/host/src/substrate.ts","packages/host/src/sync.ts","packages/host/src/tasks.ts","packages/host/src/telegram.ts","packages/host/src/telemetry/tei-probe.ts","packages/host/src/vm.ts","packages/host/src/worktree-root.ts"]} -->
# packages/host/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/host/src` implements the host-side substrate client, per-node task lifecycle, tracker sync, Telegram approvals, TEI health probe, agentOS VM definition, and worktree-root resolution.

## Interface

- `packages/host/src/substrate.ts`: exports `SubstrateClient` (`call`, `graphGet`, `graphClaim`, `claimAndPersist`, `heartbeat`, `graphRelease`, `graphComplete`, `issueGet`, `brief`), `SubstrateError`, `resolveHostBearer`, `heartbeatDue`, `HEARTBEAT_INTERVAL_MS`, `LeaseStore`, `MemoryLeaseStore`, `sseMessages`, `isIssueReply`, and view/reply types.
- `packages/host/src/sync.ts`: exports `NotionSync`, `LinearLink`, `HostSync` (`syncPr`, `verifyModelSync`), `syncTask`, `syncProperty`, `SYNC_WRITABLE`, `SyncError`, and result/input types.
- `packages/host/src/tasks.ts`: exports `TaskService` (`openTask`, `repropose`, `complete`, `heartbeatTick`, `resumeInterrupted`, `backstopSync`, `respondApproval`, `sweepApprovalTimeouts`, `statusOf`, `status`, `list`, `terminate`, `kill`), `TaskStore`, `MemoryTaskStore`, `SandboxStateStore`, `reconcileSandboxes`, `validateOpenRequest`, `hostCallTarget`, `pollCode`, `phaseOf`, `withRecordDefaults`, `interruptedTasks`, `parseApprovalTimeoutMs`, and record/dependency types.
- `packages/host/src/telegram.ts`: exports `TelegramClient`, `ApprovalBroker` (`post`, `handleUpdate`, `pollOnce`, `whoami`, `stop`), `createApprovals`, `encodeCallback`/`decodeCallback`, `newApprovalKey`, `isAuthorised`, `renderApprovalMessage`, and `TelegramError`.
- `packages/host/src/telemetry/tei-probe.ts`: exports `probeTei`, `TEI_PROBE_BATCH`, `TEI_PROBE_DIM`, `TEI_PROBE_TIMEOUT_MS`, `TEI_PROBE_REASONS`, and result types.
- `packages/host/src/vm.ts`: exports `createHostVm` and `createEnsureModelRoute`, and builds host-function collections for `issueGet`/`release`/`complete`, `modelFetch`, `runTests`, and `git-push`/`pr-create`/`commit`/`sync` conditional on route configuration.
- `packages/host/src/worktree-root.ts`: exports `worktreeRoot` and `DEFAULT_WORKTREES_ROOT`.

## Contracts

- `SubstrateClient.call` matches the JSON-RPC reply by incrementing `id`, throws `SubstrateError` on fetch failure, HTTP `>=400`, unparseable JSON/SSE, missing reply, JSON-RPC `error`, or tool `isError`; non-JSON tool text is returned raw. `brief` returns `BRIEF_UNAVAILABLE` on HTTP error, fetch error, or empty body instead of throwing.
- `LeaseStore` writes one sanitised `graph__node.lease.json` per pair with directory mode `0700` and file mode `0600`; `load` returns `null` on missing/unparseable data or empty `lease_id`, defaulting missing numeric fields. `heartbeatDue` is true at half the TTL.
- `NotionSync.updateTaskRow` and `syncProperty` throw `SyncError` before any request for properties outside `SYNC_WRITABLE`. `HostSync.syncPr` catches each half separately and returns `updated`/`no_task_row`/`attached`/`no_issue_ref`/`failed:*` without throwing.
- `validateOpenRequest` requires valid graph/node/identifier/repo values and `worktree === worktreeFor(graph_id)`. `hostCallTarget` rejects guest `--graph`/`--session`, requires `--node`, and looks up the session from the task record.
- `TaskService.releaseOnce` no-ops when `released` is already true. `complete` returns without calling the substrate when the record is missing, already released, or the trimmed summary is empty. `respondApproval` accepts only `allow_once`/`reject_once`, removes the pending entry before awaiting transport, and restores it on refusal. `sweepApprovalTimeouts` only expires entries with numeric `deadlineMs`.
- `reconcileSandboxes` never terminates containers failing `isHostSandboxLabel`; enumeration failure returns `ok: false` and it continues past individual terminate failures.
- `ApprovalBroker.handleUpdate` requires `isAuthorised`, a decodable unused key, and an offered `allow_once`/`reject_once` option before calling `respond`; it marks the key answered and persists state after the call. `probeTei` never rejects: every failure returns `state: "degraded"` with a closed `TEI_PROBE_REASONS` reason.

## Connections

- `packages/host/src/substrate.ts` imports only Node `fs`/`path` and `DEFAULT_LEASE_TTL_SECONDS` from `packages/mcp-server/src/lease.ts`; HTTP goes through injectable `fetchImpl`.
- `packages/host/src/sync.ts` depends on `redact` from `packages/mcp-server/src/redact.ts`, types from `packages/host/src/substrate.ts` and `packages/host/src/tasks.ts`, and direct Notion/Linear HTTPS endpoints via injected fetch.
- `packages/host/src/tasks.ts` depends on `packages/host/src/options.ts`, `packages/host/src/substrate-proxy.ts`, `packages/host/src/sandbox-options.ts`, `packages/host/src/seed.ts`, and `packages/host/src/substrate.ts`; collaborators arrive via `TaskServiceDeps`.
- `packages/host/src/vm.ts` is the shown file importing `@​rivet-dev/agentos`, `@​rivet-dev/agentos-sandbox`, and `@​agentos-software/claude-code`; it wires `packages/host/src/hostfns.ts`, `packages/host/src/sync.ts`, `packages/host/src/options.ts`, `packages/host/src/sandbox-provider.ts`, `packages/host/src/tasks.ts`, and `packages/host/src/telegram.ts`.
- `packages/host/src/telegram.ts` depends on `zod` and `redact`; `packages/host/src/worktree-root.ts` and `packages/host/src/telemetry/tei-probe.ts` use only Node built-ins or injected fetch.

## Review notes

- Check lease fencing end-to-end: claim persistence verification in `launch`, `heartbeatOrReclaim` single re-claim, `graphComplete` using the persisted `lease_id`, and every settle path clearing heartbeats and calling `releaseOnce`.
- Check allowlists stay closed: `SYNC_WRITABLE`, Telegram offered options, `modelFetch` header allowlist and path check, `runTests` argv construction, and `hostCallTarget` argument rejection.
- Check persistence modes and atomic rename in `TaskStore`, `LeaseStore`, `SandboxStateStore`, and `ApprovalBroker.persist`, plus defaulting in `withRecordDefaults` for older records.
- Check fail-open versus fail-closed choices are intentional: `brief` and `probeTei` degrade, `graphGet`/`issueGet` throw on unexpected shapes, `syncPr` isolates halves, and shutdown in `beginShutdown`/`startPrompt` leaves `turn_in_flight` set.

<!-- openwiki:generated -->

## Used by

- `scripts/host-smoke.ts`
- `scripts/lane-a-e2e.ts`

## Files

- `packages/host/src/substrate.ts`
- `packages/host/src/sync.ts`
- `packages/host/src/tasks.ts`
- `packages/host/src/telegram.ts`
- `packages/host/src/telemetry/tei-probe.ts`
- `packages/host/src/vm.ts`
- `packages/host/src/worktree-root.ts`
