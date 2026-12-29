<!-- openwiki:v1 {"module":"packages/projector/src (1/2)","sourcesHash":"9cd88c2416df7dbfc2dc84f491847e508c375f8f369dadbd98ec25c6c7a6cb00","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/projector/src/agent-plugins.ts","packages/projector/src/cursor-mcp.ts","packages/projector/src/cursor.ts","packages/projector/src/dataplane-hook.ts","packages/projector/src/dataplane/client.ts","packages/projector/src/dataplane/journal.ts","packages/projector/src/dataplane/pretool.ts","packages/projector/src/dataplane/session.ts","packages/projector/src/grok.ts","packages/projector/src/muse.ts","packages/projector/src/skills-fleet.ts","packages/projector/src/skills-governance.ts","packages/projector/src/skills-sync.ts","packages/projector/src/skills.ts"]} -->
# packages/projector/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase projects the substrate connection, hooks, trace state, and skills library into the files and directories that individual agent hosts read.

## Interface

- `packages/projector/src/agent-plugins.ts` exports `TARGETS`, `Target`, `Bundle`, `TURN_HOOK_COMMAND`, `TURN_HOOK_TIMEOUT_SECONDS`, `claudeCodeBundle`, `grokBuildBundle`, `hermesBundle`, `primeAgentBundle`, `generateGsdCorePlugin`, `bundleFor`, `stale`, and `writeBundle`; its CLI takes `--target`, `--out`, and optional `--check`.
- `packages/projector/src/cursor-mcp.ts` exports `cursorHome`, `defaultMcpPath`, `substrateEntry`, `ProjectionRefused`, `Plan`, and `planMcp`; its CLI supports `--check`, `--remove`, `--path`, and `--print-desired`.
- `packages/projector/src/cursor.ts` exports nothing; it runs from `process.argv` with `--check`, `--remove`, `--path`, and `--print-desired`.
- `packages/projector/src/dataplane-hook.ts` exports `runDataplaneHook`. `packages/projector/src/dataplane/client.ts` exports `Env`, `FetchLike`, `Link`, `DEFAULT_URL`, `dataplaneEnabled`, `serverUrl`, `parseObject`, `postEvent`, `callTool`, and `recordOf`. `packages/projector/src/dataplane/journal.ts` exports `JournalEntry`, `JournalState`, `journalPath`, `appendJournal`, `loadJournal`, `rememberCleared`, and `takeCleared`. `packages/projector/src/dataplane/pretool.ts` exports `PRE_TOOL_DEADLINE_MS`, `PendingCall`, `Verdict`, and `beforeTool`. `packages/projector/src/dataplane/session.ts` exports `ReceiptStamp`, `ensureTrace`, `issueCall`, `afterReceipt`, `closeSession`, and `rotateSession`.
- `packages/projector/src/grok.ts` exports `GROK_SURFACES`, `GROK_BUILD_MCP_URL`, `GROK_BOT_GATEWAY_BASE_URL`, `GROK_MCP_SERVER`, `GROK_TOOL_SURFACE`, `tokenEnvVarForSurface`, and `generateGrokPlugin`.
- `packages/projector/src/muse.ts` exports `ProjectionRefused`, `SubstrateConfig`, `sha256Hex`, `substrateConfig`, `hookSource`, `assembleBundle`, `writeBundle`, `parseValidateReport`, `parseInstalledPlugins`, and `parseCapabilityStatuses`; its CLI supports `--check` and `--bundle-only`.
- `packages/projector/src/skills.ts` exports `ROOTS`, `LIBRARY_DIR`, `EXPORTS_DIR`, `BACKUP_ROOT`, `libraryNames`, `inventory`, `activeRoots`, `sameTree`, `plan`, `apply`, `postWarning`, `defaultOptions`, `project`, and `main`. `packages/projector/src/skills-governance.ts` exports `parseGovernanceMode`, `resolveSurfaceToken`, `usesHostJobToken`, `governanceFromEnv`, `originOf`, `parseApproved`, `fetchApproved`, `readApprovedCache`, `writeApprovedCache`, `gateActions`, `evaluateGovernance`, `governanceWarning`, and `reportGovernance`. `packages/projector/src/skills-fleet.ts` exports `fleetFromEnv`, `withdrawalOrders`, `withhold`, and `reportFleet`. `packages/projector/src/skills-sync.ts` exports `SYNC_REFRESH_DATASET`, `REFRESH_PENDING_FILE`, `refreshTarget`, `postDocsRefresh`, `readPendingRefresh`, `writePendingRefresh`, `childEnv`, `execFileRunner`, `decide`, and `runSync`.

## Contracts

- `packages/projector/src/agent-plugins.ts` CLI returns 2 for missing or unknown `--target`/`--out`, 1 under `--check` when `stale` finds missing or differing files, otherwise 0; `writeBundle` creates parent directories and overwrites bundle files.
- `packages/projector/src/cursor-mcp.ts:planMcp` throws `ProjectionRefused` for invalid JSON, a non-object document, a non-object `mcpServers`, or an existing `substrate` entry not deeply equal under `canonical`; an identical entry returns `current`. Its reader throws for symlinks and non-regular files; its writer uses a PID-suffixed temporary file with mode `0o600` then `renameSync`, and `main` writes `<​file>.substrate-backup` before replacing an existing file.
- `packages/projector/src/cursor.ts` exits 1 when the target file is missing, invalid JSON, not a hooks file, or an event value is not a list of records; it replaces only the entry with `substrate-managed: true` for `sessionStart`, `postToolUse`, and `stop`, and copies a `.substrate-backup` before writing.
- `packages/projector/src/dataplane-hook.ts:runDataplaneHook` returns `""` when disabled, malformed, missing `session_id`, or on any caught error; only `PreToolUse` can return a deny or `additionalContext` JSON body. The executable reads stdin with a 1000 ms timeout and always exits 0.
- `packages/projector/src/dataplane/client.ts:postEvent` and `callTool` catch failures and return `{ ok: false }` or `null`; requests use `AbortSignal.timeout(1500)` unless `Link.signal` is set. `packages/projector/src/dataplane/pretool.ts:beforeTool` replaces the link signal with `AbortSignal.timeout(2000)` and runs its gate, checkpoint, and warning calls concurrently.
- `packages/projector/src/dataplane/journal.ts:loadJournal` returns empty state when the file cannot be opened, skips unparseable or shape-invalid lines, caches at most 64 paths, and advances the cached offset only to the last newline seen. `appendJournal` creates directories with `0o700` and appends with `0o600`.
- `packages/projector/src/skills.ts:plan` emits `link-new`, `repoint`, `backup-then-link`, `remove-own-link`, or `skip-warn`; `apply` rechecks each non-warning action with `stillAsPlanned`, verifies backup file hashes in `backUp`, writes restore lines before changing entries, and replaces links via a `.substrate-tmp` rename. `main` returns 1 under `--check` when any non-`skip-warn` action is pending.
- `packages/projector/src/skills-governance.ts:evaluateGovernance` returns null for mode `off`; `gateActions` holds only `link-new`, `backup-then-link`, and `repoint` for names absent from the approved set. `fetchApproved` caps the body at `MAX_BODY_BYTES` while reading and returns failure objects rather than throwing; `readApprovedCache` rejects oversized, malformed, wrong-version, or different-origin caches.
- `packages/projector/src/skills-sync.ts:decide` returns `refuse-dirty`, `refuse-branch`, `fetch`, `refuse-diverged`, `current`, or `ff` from porcelain, branch, ancestry, and head equality; `runSync` returns code 0 for those refusals and 1 after a failed git step wrapped as `error`.

## Connections

- `packages/projector/src/agent-plugins.ts`, `packages/projector/src/cursor-mcp.ts` import `SERVER`, `URL_TEMPLATE`, `AUTHORIZATION_TEMPLATE`, and `jsonEntry` from `packages/projector/src/swarm-workspace.ts`, which is not shown here.
- `packages/projector/src/cursor.ts` imports `isRecord` from `packages/cli/src/guards.ts` and resolves the CLI and stop script relative to its own path, overridable by `SUBSTRATE_CLI` and `SUBSTRATE_CURSOR_STOP`.
- `packages/projector/src/dataplane/client.ts` imports `resolveBearer` and `envFlag` from outside this directory; `packages/projector/src/dataplane/pretool.ts` imports binding-record helpers, `mutatingTool`, `normalizeToolName`, and `redact` from outside this directory; `packages/projector/src/dataplane/session.ts` imports trace helpers and dataplane contracts from outside this directory.
- `packages/projector/src/skills.ts` imports `SKILL_NAME_RE`, event types, governance, and fleet modules; `packages/projector/src/skills-sync.ts` imports `redact`, `resolveSurfaceToken`, and `project`/`defaultOptions`/`LIBRARY_DIR`. `packages/projector/src/muse.ts` reads `packages/mcp-server/src/redact.ts` and invokes `git` and the Muse binary.
- Host files written or read include Cursor's `mcp.json` and `hooks.json`, bundle directories for Claude Code, Grok Build, Hermes, and Prime Agent, Muse's plugin cache paths returned by its CLI, and skill roots listed in `ROOTS`.

## Review notes

- Check any change to `TURN_HOOK_COMMAND`, `TURN_HOOK_TIMEOUT_SECONDS`, or the per-target bundle paths in `packages/projector/src/agent-plugins.ts` against the host formats written there, and check that `stale` and `writeBundle` still iterate the same bundle keys.
- Check that `packages/projector/src/cursor-mcp.ts` and `packages/projector/src/cursor.ts` still refuse the shapes they currently refuse, preserve unrelated servers and hook entries, and keep backup and temporary-file behavior aligned with the write path changed.
- Check that changes under `packages/projector/src/dataplane/` keep `runDataplaneHook`, `postEvent`, `callTool`, and `beforeTool` non-throwing on the paths shown, keep deadline values, and keep journal line shapes compatible with `isEntry`.
- Check that governance changes keep `NEW_LINK_KINDS` limited to the three action kinds gated in `packages/projector/src/skills-governance.ts`, keep cache origin and version checks in `readApprovedCache`, and keep name validation against `SKILL_NAME_RE`.
- Check that `packages/projector/src/skills.ts:plan` and `apply` still agree on action kinds and `from` values, that `stillAsPlanned` still gates mutation, and that `packages/projector/src/skills-sync.ts:decide` still orders dirty, branch, ancestry, and head checks as written.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/corpus/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/operations-host.ts`
- `packages/cli/src/session/command.ts`
- `packages/collectors/src/plane.ts`
- `packages/mcp-server/src/dataplane/features/collectors/testkit.ts`
- `packages/projector/omp/substrate-capture.ts`
- `packages/projector/omp/substrate-context.ts`
- `scripts/skills-sync-smoke.ts`

## Files

- `packages/projector/src/agent-plugins.ts`
- `packages/projector/src/cursor-mcp.ts`
- `packages/projector/src/cursor.ts`
- `packages/projector/src/dataplane-hook.ts`
- `packages/projector/src/dataplane/client.ts`
- `packages/projector/src/dataplane/journal.ts`
- `packages/projector/src/dataplane/pretool.ts`
- `packages/projector/src/dataplane/session.ts`
- `packages/projector/src/grok.ts`
- `packages/projector/src/muse.ts`
- `packages/projector/src/skills-fleet.ts`
- `packages/projector/src/skills-governance.ts`
- `packages/projector/src/skills-sync.ts`
- `packages/projector/src/skills.ts`
