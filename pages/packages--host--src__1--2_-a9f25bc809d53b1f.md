<!-- openwiki:v1 {"module":"packages/host/src (1/2)","sourcesHash":"b43a16538047c796c1acfa1faa660f0690b9e5f3e0a7229e23aa517c2bac4b4d","sourceSha":"35649fef7135daea1f76b8cfbca8c43ad10fc8fe","sources":["packages/host/src/api.ts","packages/host/src/audit.ts","packages/host/src/hostfns.ts","packages/host/src/main.ts","packages/host/src/mcp-proxy.ts","packages/host/src/options.ts","packages/host/src/sandbox-options.ts","packages/host/src/sandbox-provider.ts","packages/host/src/seed.ts","packages/host/src/substrate-proxy.ts"]} -->
# packages/host/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is the host-side process that exposes task control over HTTP, prepares VM sessions, and mediates sandbox, git, and tracker access for dispatched graphs.

## Interface

- `packages/host/src/api.ts` exports `createApiServer(service, options)`, `ApiService`, and `ApiOptions`. `packages/host/src/main.ts` passes its `TaskService` and an `engineReady` callback. Routes are `POST|GET /tasks`, `GET /tasks/<​gid>/<​nid>`, `POST .../terminate|kill|repropose`, and `GET /healthz`.
- `packages/host/src/audit.ts` exports `MIN_SECRET_LENGTH`, `secretKey`, `secretHits`, `auditTotals`, `containerViolations`, `formatAudit`, and `AuditReport`; executed directly it runs `runCli`.
- `packages/host/src/hostfns.ts` exports argv builders `branchFor`, `gitArgv`, `pushArgv`, `prCreateArgv`, `commitArgv`, plus `scratchPaths`, `originMatches`, `prUrlOf`, `checkScratch`, `execFileRunner`, `gitPush`, `prCreate`, and `commit`.
- `packages/host/src/mcp-proxy.ts` exports `TRACKERS`, `StdioBridge`, `BridgeError`, `linearStateChange`, `notionTerminalWrite`, `spawnUltrathinkMcp`, `createTrackerProxy`, and `startTrackerProxy`.
- `packages/host/src/options.ts` exports route parsing/formatting (`parseRoute`, `formatRoute`, `parseTestsRoute`, `trackerRoute`), `loopbackPorts`, `networkPermissions`, `hostFunctionPermissions`, `sessionEnv`, `testRunArgv`, and library helpers `listLibrary`, `parseMountRoute`, `skillMounts`, `libraryCopyPlan`, `copyLibraryInto`.
- `packages/host/src/sandbox-options.ts` exports `isValidGraphId`, `worktreeFor`, `buildContainerSpec`, `parseSandboxEgress`, `effectiveEgress`, `egressConflict`, `egressRules`, and `seedBurstRules`.
- `packages/host/src/sandbox-provider.ts` exports `substrateDocker`, `checkDiskFloor`, `ensureImagePulled`, `defaultSandboxStatePath`, `setEgressWarnSink`, `runEgressCleanup`, `listSandboxes`, and `destroySandbox`.
- `packages/host/src/seed.ts` exports ID validators, `renderPrompt`, `seedFiles`, and path constants. `packages/host/src/substrate-proxy.ts` exports `createSubstrateProxy` and `startSubstrateProxy`. `packages/host/src/main.ts` exports nothing; it wires the process and binds the API listener.

## Contracts

- In `packages/host/src/api.ts`, malformed Host/URL returns 400, non-loopback Host or wrong port returns 421, non-`GET /healthz` without matching bearer returns 401, and non-JSON `POST` returns 415. [redacted] hashes both sides with SHA-256 before `timingSafeEqual`. Bodies over 1,000,000 bytes throw from `readBody`; `SyntaxError` maps to 400, other exceptions log to stderr and map to 500 when headers are unsent. Invalid graph/node IDs return 400; unknown tasks return 404; `terminate`/`kill` return 202 on success; `openTask`/`repropose` status and body pass through from the service.
- `packages/host/src/audit.ts` `secretHits` skips values shorter than `MIN_SECRET_LENGTH` and counts non-overlapping UTF-8 occurrences. `containerViolations` returns strings such as `label`, `port_binding:<​port>:<​ip>`, `privileged`, `token`, `writable_bind:<​bind>`, and `docker_sock`. `formatAudit` emits only storage mode, names, counts, and container violation lines.
- `packages/host/src/hostfns.ts` fixes the branch as `substrate/<​gid>`, rejects base branches failing `validBase`, limits title/body/message via `PR_TITLE_MAX`, `PR_BODY_MAX`, and `COMMIT_MESSAGE_MAX`, and builds argv arrays without a shell. `commitArgv` adds `-A` with `SCRATCH_EXCLUDE_PATHSPEC`. `gitPush` checks current branch, origin via `originMatches`, and `checkScratch` before pushing. `prCreate` returns a recorded `pr_url`/`pr_number` without calling `gh` when both are present; otherwise it records the parsed URL after `gh` succeeds. `resolveGitSite` requires `.git` to be a regular non-symlink file naming an absolute gitdir under `/.git/worktrees/`, outside the worktree, whose back-pointer resolves to that worktree.
- `packages/host/src/mcp-proxy.ts` rejects non-`POST` with 405, oversize bodies with 413, parse errors with JSON-RPC `-32700`, and non-object/batch requests with `-32600`. Notifications forward without awaiting a reply and return 202. Guards return JSON-RPC `-32001` over HTTP 200 for Linear state keys and Notion terminal/`Completed` writes. `StdioBridge` aliases duplicate in-flight IDs, times out with `BridgeError` 504, and rejects pending calls with 502 on child exit or close.
- `packages/host/src/sandbox-options.ts` `buildContainerSpec` requires `worktree === worktreeFor(graphId)`, a 1–256 character URL-safe token, and `Privileged: false`; `internal` sets `NetworkMode`, `published_loopback` publishes `3000/tcp` only to `127.0.0.1`. Read-only binds must be absolute two-part paths without `..` or `docker.sock`. Egress parsing rejects malformed `host:port` entries; unresolved allowlist hosts throw in `egressRules`/`seedBurstRules`.
- `packages/host/src/sandbox-provider.ts` runs `checkDiskFloor` (`10_737_418_240` bytes) before image pull/create, refuses when `df` is unreadable or below floor, starts published sandboxes on the internal network before applying DOCKER-USER rules and connecting the egress network, disconnects the stage network after attach, rolls back applied rule deletions and removes the container on create failure, and records state only after successful start. `destroySandbox` stops/removes before running recorded egress cleanup; `runEgressCleanup` logs per-rule failures without throwing.
- `packages/host/src/seed.ts` `renderPrompt` and `seedFiles` validate identifier, graph, node, repo, session, skill name, and skill relative paths before rendering. `packages/host/src/substrate-proxy.ts` only forwards `/mcp`, strips hop-by-hop headers including incoming `authorization`, sets its own bearer and `content-length`, returns 413 over 1,000,000 bytes, and 502 when upstream errors before headers are sent.
- `packages/host/src/main.ts` exits with code 2 when required route/token configuration is missing or invalid, when `RIVET_RUN_ENGINE=1`, when the skills directory is absent, or when tracker config fails its zod schema. It creates storage directories with mode `0o700`, starts the registry before creating the rivet client, awaits `resumeInterrupted()` before listening, and on `SIGINT`/`SIGTERM` stops approvals, begins service shutdown, closes servers, and exits after registry shutdown settles.

## Connections

Files import Node builtins (`node:http`, `node:fs`, `node:child_process`, `node:crypto`, `node:dns/promises`, `node:path`, `node:url`). Internal imports include `packages/host/src/sandbox-options.ts`, `packages/host/src/seed.ts`, `packages/host/src/tasks.ts`, `packages/host/src/substrate.ts`, `packages/host/src/options.ts`, `packages/host/src/worktree-root.ts`, `packages/host/src/vm.ts`, `packages/host/src/sync.ts`, `packages/host/src/telegram.ts`, and `packages/mcp-server/src/redact.ts`. `packages/host/src/main.ts` imports `@​rivet-dev/agentos/client` and `zod`; `packages/host/src/sandbox-provider.ts` loads `dockerode` via `createRequire` and types against `sandbox-agent`.

## Review notes

- Check ordering in `packages/host/src/api.ts`: Host validation, auth, and content-type checks precede routing; any reorder changes observable 400/401/415/421 behaviour.
- Check all new argv construction in `packages/host/src/hostfns.ts` and `packages/host/src/options.ts` stays array-based, host-fixed for repo/branch/remote, and preserves scratch exclusions and length limits.
- Check `resolveGitSite`/`registeredTo` changes against symlink, `.git` directory, cross-worktree gitdir, and missing back-pointer cases; refusals must return errors, not fall through to git execution.
- Check egress changes in `packages/host/src/sandbox-options.ts` and `packages/host/src/sandbox-provider.ts` keep apply/remove argv paired, keep start-closed ordering, and run cleanup on create failure, destroy, orphan termination, and crash-recorded state.
- Check proxy changes preserve header stripping, body bounds, ID aliasing, guard coverage over nested and string-encoded arguments, and log lines that exclude params and replies.
- Check ID validation reuse: graph IDs come from `isValidGraphId`, node IDs and repo slugs from `packages/host/src/seed.ts`; divergent local regexes change routing, worktree, and prompt behaviour together.

<!-- openwiki:generated -->

## Used by

- `scripts/host-smoke.ts`
- `scripts/lane-a-e2e.ts`

## Files

- `packages/host/src/api.ts`
- `packages/host/src/audit.ts`
- `packages/host/src/hostfns.ts`
- `packages/host/src/main.ts`
- `packages/host/src/mcp-proxy.ts`
- `packages/host/src/options.ts`
- `packages/host/src/sandbox-options.ts`
- `packages/host/src/sandbox-provider.ts`
- `packages/host/src/seed.ts`
- `packages/host/src/substrate-proxy.ts`
