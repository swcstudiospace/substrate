<!-- openwiki:v1 {"module":"packages/host/src (1/2)","sourcesHash":"3eba8f68b2c39c789148c2453bced30aa48ce30671a07bc30285b5441f0e0251","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/host/src/api.ts","packages/host/src/audit.ts","packages/host/src/hostfns.ts","packages/host/src/main.ts","packages/host/src/mcp-proxy.ts","packages/host/src/options.ts","packages/host/src/sandbox-options.ts","packages/host/src/sandbox-provider.ts","packages/host/src/seed.ts","packages/host/src/substrate-proxy.ts"]} -->
# packages/host/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/host/src` implements substrate-host's host-side task API, containment audit, route and sandbox specifications, Docker sandbox provider, VM seeding, loopback MCP proxies, and host-executed git and pull-request operations.

## Interface (exported names and what calls them)

- `packages/host/src/main.ts` is the executable entry point with no exports shown; it reads environment configuration, constructs stores and services, calls `registry.startAndWait()`, `service.resumeInterrupted()`, `createApiServer`, and conditionally `startTrackerProxy` and `startSubstrateProxy`, then registers `SIGINT`/`SIGTERM` shutdown handlers.
- `packages/host/src/api.ts` exports `createApiServer(service, options)`, `ApiService`, and `ApiOptions`. In the source shown, `main.ts` calls it with its `TaskService` instance. It serves `POST /tasks`, `GET /tasks`, `GET /tasks/<​gid>/<​nid>`, `POST /tasks/<​gid>/<​nid>/terminate`, `POST /tasks/<​gid>/<​nid>/kill`, `POST /tasks/<​gid>/<​nid>/repropose`, and `GET /healthz`.
- `packages/host/src/audit.ts` exports `MIN_SECRET_LENGTH`, `secretKey`, `secretHits`, `auditTotals`, `containerViolations`, `AuditReport`, and `formatAudit`; when executed directly it runs a CLI requiring `--sandbox-net` and accepting repeated `--sanctioned <​NAME>`.
- `packages/host/src/hostfns.ts` exports argv builders `branchFor`, `gitArgv`, `pushArgv`, `prCreateArgv`, and `commitArgv`; helpers `scratchPaths`, `originMatches`, `prUrlOf`, `checkScratch`, and `execFileRunner`; and executors `gitPush`, `prCreate`, and `commit`, all taking an injected `Runner` through `HostFnContext`.
- `packages/host/src/options.ts` exports route parsing and formatting (`parseRoute`, `formatRoute`, `parseTestsRoute`, `trackerRoute`), `loopbackPorts`, `networkPermissions`, `hostFunctionPermissions`, `sessionEnv`, `testRunArgv`, and library functions `listLibrary`, `parseMountRoute`, `skillMounts`, `libraryCopyPlan`, and `copyLibraryInto`.
- `packages/host/src/sandbox-options.ts` exports `isValidGraphId`, `worktreeFor`, `buildContainerSpec`, `parseSandboxEgress`, `effectiveEgress`, `egressConflict`, `egressRules`, and `seedBurstRules`.
- `packages/host/src/sandbox-provider.ts` exports `substrateDocker`, `checkDiskFloor`, `ensureImagePulled`, `defaultSandboxStatePath`, `setEgressWarnSink`, `runEgressCleanup`, `listSandboxes`, and `destroySandbox`.
- `packages/host/src/seed.ts` exports ID validators, `renderPrompt`, `mcpServerEntries`, and `seedFiles`. `packages/host/src/mcp-proxy.ts` exports `StdioBridge`, `spawnUltrathinkMcp`, `createTrackerProxy`, `startTrackerProxy`, `linearStateChange`, and `notionTerminalWrite`. `packages/host/src/substrate-proxy.ts` exports `secretDigest`, `refuseForeignRequest`, `createSubstrateProxy`, and `startSubstrateProxy`.

## Contracts (invariants and failure behaviour the code enforces)

- `packages/host/src/api.ts` rejects malformed Host or URL with 400, a non-loopback Host or wrong port with 421, missing or incorrect bearer token with 401 except for `GET /healthz`, non-JSON `POST` content type with 415, bodies over 1,000,000 bytes with 413, invalid JSON with 400, and invalid graph or node IDs with 400. Unknown tasks return 404; unexpected errors return 500 with a `correlation_id` and write a redacted, truncated detail line to stderr.
- `packages/host/src/audit.ts` counts only secret values at least `MIN_SECRET_LENGTH` long, using non-overlapping UTF-8 matches. `containerViolations` reports invalid graph labels, non-`127.0.0.1` port bindings, published ports on the internal network, privileged mode, missing token flags, Docker socket exposure, and writable binds other than the graph's own worktree at `/work`.
- `packages/host/src/hostfns.ts` fixes the branch as `substrate/<​gid>`, remote as `origin`, and base validation rejecting `..` and `.lock`. It enforces limits `PR_TITLE_MAX`, `PR_BODY_MAX`, and `COMMIT_MESSAGE_MAX`. Every git argv includes `-c core.hooksPath=/dev/null` and `-c core.fsmonitor=false` and pins `--git-dir` and `--work-tree`. `resolveGitSite` requires the worktree `.git` to be a regular file naming an absolute gitdir under `.git/worktrees/`, outside the worktree, whose back-pointer names that worktree. `gitPush` requires the current branch, matching origin, and a scratch-free diff; failures return `{error}` objects. `prCreate` returns an already-recorded PR without invoking `gh`; `commit` runs only the constructed add and commit argvs.
- `packages/host/src/options.ts` accepts only the exact four-segment route grammar and the listed route values, throwing otherwise. `testRunArgv` requires the canonical `worktreeFor(graphId)`, 1–8 relative `.test.ts` paths, and no absolute or `..` paths. `sessionEnv` returns exactly five keys. `copyLibraryInto` writes the library head marker only when every batch write succeeds.
- `packages/host/src/sandbox-options.ts` validates graph IDs with `GRAPH_ID_RE` plus rejection of `..`, trailing `.lock`, and trailing `.`; `buildContainerSpec` requires the canonical worktree and a 1–256 character URL-safe token, and rejects Docker socket binds. `parseSandboxEgress` treats unset or blank input as deny-all and throws on malformed `host:port` entries. `egressRules` and `seedBurstRules` throw when an allowed host has no resolved address.
- `packages/host/src/sandbox-provider.ts` refuses image work below `DISK_FLOOR_BYTES` or when `df` output is unreadable. For `published_loopback`, `create` starts the container on the internal network, applies composed `DOCKER-USER` rules for a reserved egress address, connects the egress network, then disconnects the internal network; any failure removes applied rules, disconnects, removes the container, and rethrows through the refusal path. State is recorded only after successful start. `destroy` and module-level `destroySandbox` stop and remove the container before running recorded egress cleanup. `getUrl` throws unless an internal address exists or the published binding is `127.0.0.1` with a port.
- `packages/host/src/mcp-proxy.ts` returns JSON-RPC error `-32001` for Linear state keys and for Notion `Completed` or terminal `Status` values, without forwarding those calls. `StdioBridge` rejects pending requests with 502 on child exit or proxy close and 504 on timeout, and rewrites colliding request IDs through aliases. `packages/host/src/substrate-proxy.ts` drops hop-by-hop headers including incoming `authorization`, then sets `authorization` from the configured bearer.

## Connections (what it depends on)

- These files import Node built-ins for HTTP, child processes, filesystem, crypto, DNS, and path handling. `packages/host/src/api.ts`, `packages/host/src/hostfns.ts` import `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/host/src/main.ts` imports from files not shown here, including `./tasks.ts`, `./vm.ts`, `./substrate.ts`, `./sync.ts`, and `./telegram.ts`, and passes their objects into the files described above. `packages/host/src/hostfns.ts` depends structurally on `GraphView` and `TaskRecord` types from those unseen files without importing their implementations.
- `packages/host/src/sandbox-provider.ts` loads `dockerode` through `createRequire`, invokes `df` and `iptables` through `execFileSync` defaults, and uses `SandboxStateStore` imported from `./tasks.ts`. `packages/host/src/mcp-proxy.ts` spawns `ultrathink-mcp serve <​tracker>` children; `packages/host/src/substrate-proxy.ts` forwards HTTP requests to a configured upstream URL.

## Review notes (what to check when it changes)

- Check validation order in `packages/host/src/api.ts` and the proxy guards: Host, token or secret, content type, body size, JSON parsing, and ID validation each produce distinct status codes, and `GET /healthz` is the only API route bypassing bearer and content-type checks.
- Check that logs and outputs still carry only names, counts, methods, tool names, truncated redacted tails, or correlation IDs—not secret values, request bodies, child stderr, or tracker parameters.
- Check every new external command for argv-array construction without a shell, fixed targets, and the git guard arguments; re-check `resolveGitSite` and `registeredTo` together for symlink, size, and back-pointer cases.
- Check egress changes against both network modes and against the start, rollback, seed-burst, destroy, and boot-cleanup paths, because rule insertion order and recorded delete argvs are part of the behaviour.
- Check ID, path, and length limits at each boundary (`api.ts`, `seed.ts`, `sandbox-options.ts`, `options.ts`, `hostfns.ts`) rather than assuming an earlier caller already validated the same value.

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
