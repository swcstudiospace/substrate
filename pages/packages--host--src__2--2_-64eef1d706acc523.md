<!-- openwiki:v1 {"module":"packages/host/src (2/2)","sourcesHash":"06325654a23c1a176f2b62fdb88162d83e7751f8d558cbc5883c76133748988e","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/host/src/substrate.ts","packages/host/src/sync.ts","packages/host/src/tasks.ts","packages/host/src/telegram.ts","packages/host/src/telemetry/tei-probe.ts","packages/host/src/vm.ts","packages/host/src/worktree-root.ts"]} -->
# packages/host/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This layer runs one Claude Code task per graph node in its graph VM, coordinating substrate leases, tracker updates, human approvals, and sandbox lifecycle.

## Interface

- `packages/host/src/substrate.ts` exports `SubstrateClient` (`call`, `graphGet`, `graphClaim`, `claimAndPersist`, `heartbeat`, `graphRelease`, `graphComplete`, `issueGet`, `brief`), `LeaseStore`/`MemoryLeaseStore`, `resolveHostBearer`, `heartbeatDue`, `sseMessages`, `isIssueReply`, `SubstrateError`, and view/reply types. `packages/host/src/tasks.ts` and `packages/host/src/vm.ts` drive it through `SubstrateLike`/`HostVmConfig`.
- `packages/host/src/tasks.ts` exports `TaskService` (`openTask`, `repropose`, `resumeInterrupted`, `heartbeatTick`, `complete`, `backstopSync`, `recordApproval`/`resolveApproval`/`respondApproval`/`sweepApprovalTimeouts`, `status`/`list`, `terminate`, `kill`, `releaseOnce`, `beginShutdown`), `TaskStore`/`MemoryTaskStore`, `SandboxStateStore`, `reconcileSandboxes`, `phaseOf`, `withRecordDefaults`, `pollCode`, `validateOpenRequest`, `hostCallTarget`, `loadProxySecret`, and `parseApprovalTimeoutMs`.
- `packages/host/src/sync.ts` exports `NotionSync`, `LinearLink`, `HostSync` (`syncPr`, `verifyModelSync`), `syncTask`, `syncProperty`, and `SYNC_WRITABLE`; `packages/host/src/vm.ts` exposes the model-callable `sync` host function via `syncTask`.
- `packages/host/src/telegram.ts` exports `TelegramClient`, `ApprovalBroker`, `createApprovals`, `encodeCallback`/`decodeCallback`, `newApprovalKey`, `isAuthorised`, and `renderApprovalMessage`. `packages/host/src/vm.ts` posts through the broker and wires `TaskService.respondApproval` as its `respond` dependency.
- `packages/host/src/vm.ts` exports `createHostVm` and `createEnsureModelRoute`; `packages/host/src/worktree-root.ts` exports `worktreeRoot`; `packages/host/src/telemetry/tei-probe.ts` exports `probeTei` and its result/reason types.

## Contracts

- `SubstrateClient.call` in `packages/host/src/substrate.ts` matches the JSON-RPC reply by request id, throws `SubstrateError` on transport failure, HTTP ≥400, RPC error, tool `isError`, missing reply, or unparseable SSE/JSON, and returns parsed `content[0].text` JSON or raw text otherwise. `brief` instead returns `BRIEF_UNAVAILABLE` on any failure or empty body; `issueGet` throws unless `isIssueReply` matches.
- [redacted] in `resolveHostBearer` checks `SUBSTRATE_TOKEN_SUBSTRATE`, `SUBSTRATE_TOKEN`, `SUBSTRATE_TOKEN_FILE`, then the tokens-dir file; absent yields `null` and requests go without `Authorization`. `LeaseStore` writes `0o700` dirs/`0o600` files with sanitized graph/node filenames; `load` returns `null` on missing/invalid data. `heartbeatDue` is true at half the TTL; `HEARTBEAT_INTERVAL_MS` is half `DEFAULT_LEASE_TTL_SECONDS`.
- In `packages/host/src/tasks.ts`, `validateOpenRequest` rejects invalid ids/slugs and any worktree other than `worktreeFor(graph_id)`. `hostCallTarget` rejects guest `--graph`/`--session`, requires a valid `--node`, and derives graph/session from the actor key and record. `releaseOnce` is idempotent via `released`; `complete` requires a non-empty summary (truncated to `DOD_SUMMARY_MAX`) and uses the persisted `lease_id`. `respondApproval` accepts only `allow_once`/`reject_once`, removes the pending entry synchronously before awaiting, and restores it on transport refusal. Resumes are capped by `MAX_RESUMES`; the transition outbox is capped at `OUTBOX_MAX`.
- `packages/host/src/sync.ts` refuses any Notion property outside `SYNC_WRITABLE` before requesting; `syncProperty` throws on other names. `HostSync.syncPr` never throws and reports each half independently; `syncTask` errors unless the supplied PR URL equals the recorded `pr_url` and only marks `synced_at`/`sync_by:"model"` when neither half failed.
- `packages/host/src/telegram.ts` only offers `allow_once`/`reject_once` buttons, authorises by numeric user id plus chat id, rejects already-answered or in-flight keys, and persists offset/keys with `0o600` temp-rename writes. `probeTei` in `packages/host/src/telemetry/tei-probe.ts` never rejects, short-circuits after a non-200 `/health`, and returns `ok` only for a 384-dimension first vector.
- `packages/host/src/vm.ts` forwards model requests only for paths starting `/` without `..` and an allowlist of headers; `worktreeRoot` in `packages/host/src/worktree-root.ts` returns the first absolute colon-separated entry or `DEFAULT_WORKTREES_ROOT`.

## Connections

- `packages/host/src/substrate.ts` depends on Node `fetch`, `node:fs`/`node:path`, and `DEFAULT_LEASE_TTL_SECONDS` from `../../mcp-server/src/lease.ts`; it calls `POST /mcp`, `/issue`, and `/brief` on the substrate base URL.
- `packages/host/src/tasks.ts` depends on `./options.ts`, `./seed.ts`, `./sandbox-options.ts`, `./substrate-proxy.ts`, and the `SubstrateLike`/`HostSyncLike`/`VmHandle` seams; collaborators are constructor-injected.
- `packages/host/src/sync.ts` depends on `redact` from `../../mcp-server/src/redact.ts` and calls the Notion and Linear HTTP APIs. `packages/host/src/vm.ts` is the shown rivet-importing file, wiring `@​rivet-dev/agentos`, `./hostfns.ts`, `./sandbox-provider.ts`, and the collections above. `packages/host/src/telegram.ts` depends on `zod` and `redact`.

## Review notes

- Check any change to bearer/secret handling keeps values out of logs and error strings, and preserves the resolution order and fail-null behaviour in `packages/host/src/substrate.ts` and the `0o600` file modes in the stores.
- Check lease changes preserve fencing on the persisted `lease_id`, the single re-claim (no loop) in `heartbeatOrReclaim`, and release idempotence across settle, terminate, kill, and shutdown paths.
- Check sync changes do not widen `SYNC_WRITABLE`, do not let one tracker half suppress the other, and keep `syncTask` bound to the recorded PR URL.
- Check approval changes preserve the synchronous single-answer claim, the authorisation checks, and the deadline sweep's use of `respondApproval`; check sandbox reconciliation still never terminates unlabeled containers and runs egress cleanup before forgetting state.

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
