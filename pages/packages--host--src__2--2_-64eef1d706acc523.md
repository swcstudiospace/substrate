<!-- openwiki:v1 {"module":"packages/host/src (2/2)","sourcesHash":"dd64d058b30742518f920cc3d8a4fbb33d2c1c3c348f817f939b6d01477bcbac","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/host/src/substrate.ts","packages/host/src/sync.ts","packages/host/src/tasks.ts","packages/host/src/telegram.ts","packages/host/src/telemetry/tei-probe.ts","packages/host/src/vm.ts","packages/host/src/worktree-root.ts"]} -->
# packages/host/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/host/src` runs one Claude Code task per graph node in a VM, bridging the substrate lease service, tracker sync, and Telegram permission approvals.

## Interface

- `packages/host/src/substrate.ts`: exports `SubstrateClient` (`call`, `graphGet`, `graphClaim`, `claimAndPersist`, `heartbeat`, `graphRelease`, `graphComplete`, `issueGet`, `brief`), `LeaseStore`/`MemoryLeaseStore`, `resolveHostBearer`, `heartbeatDue`, `sseMessages`, `isIssueReply`, `SubstrateError`, and types `GraphView`, `ClaimReply`, `Dod`, `LeaseRecord`. Called by `packages/host/src/tasks.ts` (`TaskService`) and `packages/host/src/vm.ts` (guest host functions).
- `packages/host/src/sync.ts`: exports `NotionSync`, `LinearLink`, `HostSync` (`syncPr`, `verifyModelSync`), `syncTask`, `syncProperty`, `SYNC_WRITABLE`, `SyncError`. `TaskService.backstopSync` calls `HostSync`; `packages/host/src/vm.ts` calls `syncTask`.
- `packages/host/src/tasks.ts`: exports `TaskService` (`openTask`, `complete`, `heartbeatTick`, `resumeInterrupted`, `respondApproval`, `terminate`, `kill`, `status`, `list`), `TaskStore`/`MemoryTaskStore`, `SandboxStateStore`, `reconcileSandboxes`, `validateOpenRequest`, `hostCallTarget`, `pollCode`, `interruptedTasks`, `withRecordDefaults`, `parseApprovalTimeoutMs`.
- `packages/host/src/telegram.ts`: exports `TelegramClient`, `ApprovalBroker` (`post`, `handleUpdate`, `pollOnce`, `whoami`), `createApprovals`, `encodeCallback`/`decodeCallback`, `newApprovalKey`, `isAuthorised`, `renderApprovalMessage`. `packages/host/src/vm.ts` calls `broker.post` on `permission_request` events.
- `packages/host/src/telemetry/tei-probe.ts`: exports `probeTei` plus `TEI_PROBE_BATCH`, `TEI_PROBE_DIM`, `TEI_PROBE_TIMEOUT_MS`, `TEI_PROBE_REASONS`.
- `packages/host/src/vm.ts`: exports `createHostVm` and `createEnsureModelRoute`; it builds the rivet VM definition and its `substrate`, `modelFetch`, `runTests`, and git host-function collections.
- `packages/host/src/worktree-root.ts`: exports `worktreeRoot` and `DEFAULT_WORKTREES_ROOT`.

## Contracts

- `SubstrateClient.call` in `packages/host/src/substrate.ts` throws `SubstrateError` on fetch failure, HTTP status ≥400, unparseable JSON/SSE, missing reply id, JSON-RPC `error`, or `result.isError`; `brief` instead returns `BRIEF_UNAVAILABLE` on any error or empty body. `resolveHostBearer` checks `SUBSTRATE_TOKEN_SUBSTRATE`, `SUBSTRATE_TOKEN`, `SUBSTRATE_TOKEN_FILE`, then the tokens-dir file, returning `null` when none yield a value.
- `LeaseStore.load` in `packages/host/src/substrate.ts` returns `null` unless `lease_id` is a non-empty string; missing numeric fields default to `0` and `DEFAULT_LEASE_TTL_SECONDS`. `heartbeatDue` is true at half the TTL.
- `packages/host/src/sync.ts`: `syncProperty` and `NotionSync.updateTaskRow` throw `SyncError` for any property outside `SYNC_WRITABLE` before a request is made. `HostSync.syncPr` catches each half separately and returns `updated`/`no_task_row`/`attached`/`no_issue_ref`/`failed:*` strings. `syncTask` returns `{error}` unless the record exists, has `pr_url`/`pr_number`, the supplied URL equals `record.pr_url`, and the graph and node exist; it writes `synced_at`/`sync_by:"model"` only when neither half starts with `failed:`.
- `packages/host/src/tasks.ts`: `openTask` returns 400 on invalid body or unknown graph/node, 409 when claimed by a non-`HOST_SURFACE` surface or the claim is refused, 502 after releasing the claim when lease persistence cannot be verified or later setup throws. `releaseOnce` is a no-op once `record.released` is set. `heartbeatOrReclaim` makes at most one `claimAndPersist` attempt after a refused or missing lease; `heartbeatTick` then marks the turn failed with `exit_code:1`. `complete` requires a non-empty trimmed summary (capped at `DOD_SUMMARY_MAX`) and rejects already-released records. `respondApproval` accepts only `allow_once`/`reject_once`, removes the pending entry before awaiting the VM, and restores it when the transport does not return `accepted`.
- `packages/host/src/telegram.ts`: `decodeCallback` matches only `ap:<​13 base32 chars>:<​digit>`; `isAuthorised` requires the sender id to be in `userIds` and the chat id to equal `chatId`. `ApprovalBroker.handleUpdate` answers `expired` for unknown, answered, in-flight, or non-offered options.
- `packages/host/src/telemetry/tei-probe.ts`: `probeTei` returns `degraded` with a closed reason (`health-not-200`, `embed-not-200`, `unreachable`, `bad-response`, `wrong-dim`) instead of throwing, and skips the embeddings call when `/health` is not 200.

## Connections

- `packages/host/src/substrate.ts` imports `DEFAULT_LEASE_TTL_SECONDS` from `packages/mcp-server/src/lease.ts`; `packages/host/src/sync.ts` and `packages/host/src/vm.ts` import `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/host/src/tasks.ts` depends on `./options.ts`, `./substrate-proxy.ts`, `./sandbox-options.ts`, `./seed.ts`, and `./substrate.ts`; `packages/host/src/vm.ts` depends on `@​rivet-dev/agentos`, `@​agentos-software/claude-code`, `zod`, `./hostfns.ts`, `./options.ts`, `./sandbox-provider.ts`, and the other files above.
- External endpoints in the shown code: substrate at `DEFAULT_SUBSTRATE_BASE`, Notion and Linear APIs in `packages/host/src/sync.ts`, Telegram API in `packages/host/src/telegram.ts`, and the TEI base URL passed to `probeTei`.

## Review notes

- Check any change to bearer resolution order in `resolveHostBearer`, lease fencing in `graphComplete`/`heartbeat`, or the persist-then-verify step in `openTask` against restart and re-claim paths.
- Check changes to `SYNC_WRITABLE`, `syncTask`'s recorded-URL comparison, or `HostSync` result strings, since `TaskService.backstopSync` branches on `trackerRoute` and `failed:` prefixes.
- Check approval changes for the single-answer claim-before-await in `respondApproval` and the offered-option check in `ApprovalBroker.handleUpdate`; check `reconcileSandboxes` so only host-labelled containers reach `terminate`.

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
