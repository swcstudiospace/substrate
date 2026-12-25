<!-- openwiki:v1 {"module":"packages/host/src (1/2)","sourcesHash":"d6b11ff452a691430d12436a3c443dd49dab72aaef52ea3f9b31eecba92f7738","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/host/src/api.ts","packages/host/src/audit.ts","packages/host/src/hostfns.ts","packages/host/src/main.ts","packages/host/src/mcp-proxy.ts","packages/host/src/options.ts","packages/host/src/sandbox-options.ts","packages/host/src/sandbox-provider.ts","packages/host/src/seed.ts","packages/host/src/substrate-proxy.ts"]} -->
# packages/host/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/host/src` is the substrate-host daemon that exposes the task API, configures VM and sandbox containment, seeds dispatched sessions, performs host-side git and tracker operations, and proxies MCP traffic on loopback.

## Interface

- `packages/host/src/api.ts`: exports `ApiService`, `ApiOptions`, and `createApiServer(service, options)`; `packages/host/src/main.ts` calls it with the `TaskService` instance, an engine-readiness callback, and the required API token. `packages/host/src/audit.ts`: exports `MIN_SECRET_LENGTH`, `secretKey`, `secretHits`, `auditTotals`, `containerViolations`, `AuditReport`, and `formatAudit`; its CLI entry runs only when the file is executed directly.
- `packages/host/src/hostfns.ts`: exports `branchFor`, `gitArgv`, `pushArgv`, `prCreateArgv`, `commitArgv`, `scratchPaths`, `originMatches`, `execFileRunner`, `checkScratch`, `gitPush`, `prCreate`, `prUrlOf`, `commit`, related result/context types, and limits such as `PR_TITLE_MAX`, `PR_BODY_MAX`, and `COMMIT_MESSAGE_MAX`.
- `packages/host/src/mcp-proxy.ts`: exports `TRACKERS`, `MAX_BODY_BYTES`, `DEFAULT_TIMEOUT_MS`, `DEFAULT_ULTRATHINK_MCP`, `REFUSED_CODE`, `linearStateChange`, `notionTerminalWrite`, `StdioBridge`, `spawnUltrathinkMcp`, `createTrackerProxy`, and `startTrackerProxy`; `main.ts` starts it only when `trackerRoute(route)` is `vm_mcp`.
- `packages/host/src/options.ts`: exports route parsing and formatting (`parseRoute`, `formatRoute`, `parseTestsRoute`, `trackerRoute`), `loopbackPorts`, `networkPermissions`, `hostFunctionPermissions`, `sessionEnv`, `testRunArgv`, mount-route helpers (`parseMountRoute`, `listLibrary`, `skillMounts`, `libraryCopyPlan`, `copyLibraryInto`), and re-exports `WORKTREES_ROOT` and `worktreeFor`.
- `packages/host/src/sandbox-options.ts`: exports `SANDBOX_IMAGE`, `SANDBOX_NETWORK`, `SANDBOX_PORT`, `GRAPH_LABEL`, `WORKTREES_ROOT`, `GRAPH_ID_RE`, `isValidGraphId`, `worktreeFor`, `buildContainerSpec`, `parseSandboxEgress`, `effectiveEgress`, `egressConflict`, `egressRules`, and `seedBurstRules`. `packages/host/src/sandbox-provider.ts`: exports `DISK_FLOOR_BYTES`, `checkDiskFloor`, `ensureImagePulled`, `defaultSandboxStatePath`, `setEgressWarnSink`, `runEgressCleanup`, `listSandboxes`, `destroySandbox`, `EGRESS_NETWORK`, `EGRESS_SUBNET`, and `substrateDocker`.
- `packages/host/src/seed.ts`: exports ID validators (`NODE_ID_RE`, `IDENTIFIER_RE`, `REPO_SLUG_RE`, `isValidNodeId`, `isValidIdentifier`, `isValidRepoSlug`), VM path constants, `ADDITIONAL_INSTRUCTIONS`, `renderPrompt`, `seedFiles`, `SEED_EGRESS`, and seed input/file types. `packages/host/src/substrate-proxy.ts`: exports `SUBSTRATE_PROXY_PORT`, `SUBSTRATE_PROXY_URL`, `SUBSTRATE_PROXY_PATH`, `MAX_BODY_BYTES`, `createSubstrateProxy`, and `startSubstrateProxy`; `main.ts` starts it only when `SubstrateClient` exposes a bearer.
- `packages/host/src/main.ts` has no exports in the supplied source; it wires configuration, storage, `TaskService`, the rivet registry/client, sandbox reconciliation, approval polling, proxies, the API listener, and signal handlers.

## Contracts

- `api.ts` bounds request bodies at 1,000,000 bytes, returns `400` for malformed Host/URL or invalid JSON, `421` when Host is not `127.0.0.1`, `localhost`, or `[::1]` on the bound port, `401` without the bearer outside `GET /healthz`, `415` for non-JSON POSTs, `404` for unknown tasks/routes, and `500` after writing other errors to stderr. Task paths require valid graph and node IDs.
- `audit.ts` treats a name as secret-bearing when an underscore-delimited segment is in its fixed credential-word set; `secretHits` skips values shorter than `MIN_SECRET_LENGTH` and counts non-overlapping UTF-8 occurrences. `containerViolations` emits strings for label, port-binding, network-mode, privileged, token-command, writable-bind, and docker-socket findings.
- `hostfns.ts` builds argv arrays rather than shell strings; push is fixed to `git push origin substrate/<​gid>`; PR creation validates repo slug, title, body, and base branch; commit rejects empty, overlong, or dash-leading messages and excludes `**/.substrate-*` on add. `resolveGitSite` refuses a `.git` that is not a small regular file naming an absolute gitdir under `.git/worktrees/`, outside the worktree, with a back-pointer registered to that worktree.
- `options.ts` rejects routes outside the four-segment grammar and tests routes outside `sandbox|oneshot|none`; `testRunArgv` requires the canonical worktree, 1–8 relative `.test.ts` paths without `..`, and emits a network-less Docker argv. `sandbox-options.ts` validates graph IDs, worktree equality, token shape, network value, and read-only binds, and refuses docker-socket binds.
- `sandbox-provider.ts` checks the 10 GiB disk floor before image pull, validates the container spec before Docker calls, parses and conflict-checks egress before Docker calls, starts published sandboxes on the internal network before applying DOCKER-USER rules and connecting the egress network, disconnects the staging network afterwards, and on failure removes applied rules, disconnects egress, and removes the container.
- `mcp-proxy.ts` accepts only POST to `/mcp/notion` or `/mcp/linear`, bounds bodies, rejects batches, returns JSON-RPC `-32001` for Linear state-key writes and Notion `Completed` or terminal `Status` writes, aliases duplicate in-flight IDs per tracker, and rejects pending requests on child exit, timeout, or proxy close. `substrate-proxy.ts` strips hop-by-hop headers including the incoming `authorization`, sets the host bearer itself, bounds bodies at 1,000,000 bytes, and returns `502` when the upstream request errors.

## Connections

These files import Node built-ins (`node:http`, `node:fs`, `node:child_process`, `node:crypto`, `node:dns/promises`, `node:path`, `node:url`, `node:readline`) and internal modules including `sandbox-options.ts`, `seed.ts`, `options.ts`, `worktree-root.ts`, `substrate-proxy.ts`, and `../../mcp-server/src/redact.ts`. `main.ts` also imports `@​rivet-dev/agentos/client`, `zod`, and sibling host modules not supplied here, including `tasks.ts`, `vm.ts`, `substrate.ts`, `sync.ts`, `sandbox-provider.ts`, and `telegram.ts`. Runtime connections shown are Docker via dockerode or `docker` CLI calls, `git` and `gh` through injected runners, `ultrathink-mcp` child processes, the rivet engine endpoint, and loopback listeners on ports 7411, 7412, and 7413.

## Review notes

Check that every new API route preserves the Host, bearer, content-type, body-bound, ID-validation, and status-code order in `createApiServer`. Check that new git or PR inputs cannot alter argv targets, remotes, branches, refspecs, or the `.git` resolution rules. Check that egress changes preserve start-closed ordering, DNS handling, rollback, recorded cleanup argv, and the internal-network refusal. Check that proxy changes still refuse tracker state writes before forwarding, keep credentials out of forwarded headers and log lines, and preserve ID aliasing and timeout behaviour. Check that seed or prompt changes keep IDs validated, skill paths constrained, and tracker locators separate from tokens.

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
