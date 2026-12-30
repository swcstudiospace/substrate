<!-- openwiki:v1 {"module":"packages/projector/src (1/2)","sourcesHash":"3cd264a7f3fc6dc43721fa93462fdebfec338f7765666ab9a04e8f95fa9e29c5","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/projector/src/agent-plugins.ts","packages/projector/src/cursor-mcp.ts","packages/projector/src/cursor.ts","packages/projector/src/dataplane-hook.ts","packages/projector/src/dataplane/client.ts","packages/projector/src/dataplane/journal.ts","packages/projector/src/dataplane/pretool.ts","packages/projector/src/dataplane/session.ts","packages/projector/src/grok.ts","packages/projector/src/muse-capture.ts","packages/projector/src/muse.ts","packages/projector/src/skills-fleet.ts","packages/projector/src/skills-governance.ts","packages/projector/src/skills-sync.ts","packages/projector/src/skills.ts"]} -->
# packages/projector/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase projects the substrate's MCP connection, hooks, and skills into the configuration formats of different agent hosts and reports related activity back to the substrate.

## Interface

- `packages/projector/src/agent-plugins.ts` exports `TURN_HOOK_COMMAND`, `TURN_HOOK_TIMEOUT_SECONDS`, `TARGETS`, `Target`, `Bundle`, `claudeCodeBundle`, `grokBuildBundle`, `hermesBundle`, `primeAgentBundle`, `GsdCorePluginOptions`, `generateGsdCorePlugin`, `bundleFor`, `stale`, and `writeBundle`; its CLI writes bundles or compares them with `--check`.
- `packages/projector/src/cursor-mcp.ts` exports `cursorHome`, `defaultMcpPath`, `substrateEntry`, `ProjectionRefused`, `Plan`, and `planMcp`; its CLI creates, appends to, checks, prints, or removes the `substrate` entry in Cursor's `mcp.json`.
- `packages/projector/src/cursor.ts` exports nothing; as a CLI it adds, replaces, checks, or removes its `substrate-managed` entries in Cursor's `hooks.json`.
- `packages/projector/src/dataplane-hook.ts` exports `runDataplaneHook`; as a CLI it reads one hook envelope from stdin and prints at most a `PreToolUse` JSON reply.
- `packages/projector/src/dataplane/client.ts` exports `Env`, `FetchLike`, `DEFAULT_URL`, `dataplaneEnabled`, `Link`, `serverUrl`, `parseObject`, `Emitted`, `postEvent`, `callTool`, and `recordOf`.
- `packages/projector/src/dataplane/journal.ts` exports `JournalEntry`, `JournalState`, `stateDir`, `journalPath`, `appendJournal`, `loadJournal`, `rememberCleared`, and `takeCleared`.
- `packages/projector/src/dataplane/pretool.ts` exports `PRE_TOOL_DEADLINE_MS`, `PendingCall`, `Verdict`, and `beforeTool`; `packages/projector/src/dataplane/session.ts` exports `ReceiptStamp`, `ensureTrace`, `issueCall`, `afterReceipt`, `closeSession`, and `rotateSession`.
- `packages/projector/src/grok.ts` exports `GROK_SURFACES`, `GrokSurface`, `GROK_BUILD_MCP_URL`, `GROK_BOT_GATEWAY_BASE_URL`, `GROK_MCP_SERVER`, `GROK_TOOL_SURFACE`, `GrokTool`, `GrokPluginOptions`, `GrokMcpEntry`, `GrokGatewayEntry`, `GrokPluginManifest`, `tokenEnvVarForSurface`, and `generateGrokPlugin`, which throws on an unknown surface.
- `packages/projector/src/muse-capture.ts` exports `runMuseCapture`.
- `packages/projector/src/muse.ts` exports `ProjectionRefused`, `SubstrateConfig`, `sha256Hex`, `substrateConfig`, `hookSource`, `assembleBundle`, `writeBundle`, `ValidateReport`, `parseValidateReport`, `InstalledPlugin`, `parseInstalledPlugins`, and `parseCapabilityStatuses`; its CLI assembles, validates, installs, updates, or checks a Muse plugin.
- `packages/projector/src/skills-fleet.ts` exports `FleetOptions`, `Order`, `fleetFromEnv`, `withdrawalOrders`, `withhold`, and `reportFleet`.
- `packages/projector/src/skills-governance.ts` exports governance constants including `GOVERNANCE_ENV`, `MAX_APPROVED`, `MAX_BODY_BYTES`, `MAX_CACHE_BYTES`, `FETCH_TIMEOUT_MS`, and `RENOTIFY_MS`, plus `parseGovernanceMode`, `resolveSurfaceToken`, `usesHostJobToken`, `governanceFromEnv`, `skillsGovernanceConfigWarnings`, `originOf`, `parseApproved`, `fetchApproved`, `readApprovedCache`, `writeApprovedCache`, `gateActions`, `governancePaths`, `evaluateGovernance`, `governanceWarning`, and `reportGovernance`.
- `packages/projector/src/skills-sync.ts` exports `SYNC_REFRESH_DATASET`, `refreshTarget`, `postDocsRefresh`, `REFRESH_PENDING_FILE`, `readPendingRefresh`, `writePendingRefresh`, `childEnv`, `execFileRunner`, `decide`, and `runSync`.
- `packages/projector/src/skills.ts` exports `GROK_KNOWN_REAL`, `ROOTS`, `LIBRARY_DIR`, `EXPORTS_DIR`, `BACKUP_ROOT`, `WARNED_STATE`, `libraryNames`, `inventory`, `activeRoots`, `sameTree`, `plan`, `apply`, `postWarning`, `defaultOptions`, `project`, and `main`, together with the `Root`, `Inventory`, `Action`, and related types.

## Contracts

- Bundles and entries are built from literal templates imported or constructed in the source; `packages/projector/src/muse.ts:assembleBundle` throws `ProjectionRefused` if the current environment token string appears in any generated bundle file.
- `packages/projector/src/agent-plugins.ts:stale` reports missing files and files whose bytes differ; its `--check` mode writes nothing and returns 1 for any stale file, and usage errors return 2.
- `packages/projector/src/cursor-mcp.ts:planMcp` returns `current` for an identical existing entry, refuses invalid JSON, a non-object document, a non-object `mcpServers`, or a differing existing `substrate` entry, and `--remove` drops only that key; `readFile` and `writeFile` refuse symlinks, and writes go through a temporary file renamed over the target.
- `packages/projector/src/cursor.ts` exits 1 when the target file is missing, invalid JSON, not a hooks file, or an expected event is not a list of entries; it rewrites only entries with `substrate-managed: true`, removes the capture-only `postToolUseFailure` entry when capture is off, and copies the original to a `.substrate-backup` file before writing.
- `packages/projector/src/dataplane-hook.ts:runDataplaneHook` returns an empty string when the data plane is disabled, the envelope is not an object, the session id is missing, or any caught error occurs; `packages/projector/src/dataplane/client.ts:postEvent` and `callTool` return failure values or `null` instead of throwing, and requests use `AbortSignal.timeout` when no shared signal is supplied.
- `packages/projector/src/dataplane/journal.ts:loadJournal` skips unparseable or wrongly shaped lines, reads only up to the last complete line, keeps at most 64 cached journals, and assigns `call_seq` by first-seen order of call ids.
- `packages/projector/src/dataplane/pretool.ts:beforeTool` runs its three checks under one `PRE_TOOL_DEADLINE_MS` signal and returns a block only from the pause gate or from a held steering boundary on a mutating tool.
- In `packages/projector/src/skills-governance.ts`, `parseGovernanceMode` maps unknown values to `off`; `fetchApproved` caps the response body while reading; `readApprovedCache` rejects oversized, malformed, wrong-version, or different-origin caches; `gateActions` holds only `link-new`, `backup-then-link`, and `repoint` actions whose names are outside the approved set.
- `packages/projector/src/skills.ts:plan` links only absent names in `link` roots, repoints only links resolving into the exports directory, backs up only byte-identical real directories, and otherwise emits `skip-warn` without changing the entry; `apply` re-checks each target with `stillAsPlanned` before changing it.
- `packages/projector/src/skills-sync.ts:decide` returns refusal decisions for a dirty tree, a non-`main` branch, or a non-fast-forward history before any merge is attempted in `runSync`; refusals return code 0 and failed git steps return code 1.

## Connections

- `packages/projector/src/agent-plugins.ts` and `packages/projector/src/cursor-mcp.ts` import `jsonEntry`, `SERVER`, `URL_TEMPLATE`, and `AUTHORIZATION_TEMPLATE` from `packages/projector/src/swarm-workspace.ts`.
- `packages/projector/src/cursor.ts` imports `isRecord` from `packages/cli/src/guards.ts` and `captureEnabled` from `packages/projector/src/tool-capture.ts`.
- `packages/projector/src/dataplane/client.ts` imports token resolution from `packages/cli/src/token.ts`, `envFlag` from `packages/mcp-server/src/env-flag.ts`, and `REPORT_HEADER` from `packages/mcp-server/src/dataplane/contracts.ts`.
- `packages/projector/src/dataplane/pretool.ts` imports binding records from `packages/cli/src/steer/binding-record.ts`, tool helpers from `packages/mcp-server/src/dataplane/contracts.ts`, and `redact` from `packages/mcp-server/src/redact.ts`; `packages/projector/src/dataplane/session.ts` imports trace helpers from `packages/observability/src/trace.ts`.
- `packages/projector/src/muse.ts` reads `packages/mcp-server/src/redact.ts` as copyable source and records its git commit and sha256 in the bundle; `packages/projector/src/muse-capture.ts` delegates to `packages/projector/src/tool-capture-hook.ts`.
- `packages/projector/src/skills.ts`, `packages/projector/src/skills-governance.ts`, `packages/projector/src/skills-fleet.ts`, and `packages/projector/src/skills-sync.ts` import from each other and from `packages/mcp-server/src/skills/propose.ts`, `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`.

## Review notes

- Check that template strings, server names, and hook commands changed here still match the formats written by the swarm workspace and CLI code they mirror by construction.
- Check both the writing and `--check` paths of every CLI, including exit codes, backup files, and whether check mode writes any cache or state file.
- Check refusal paths that leave files untouched: differing existing entries, symlinks, invalid JSON, and wrongly shaped documents.
- Check capture on/off transitions, since they change which hook entries are desired or retired in `packages/projector/src/cursor.ts` and which files `packages/projector/src/muse.ts` assembles.
- Check that new deadline, size-cap, or cache changes keep the existing fallback order: live answer, then cache, then no approved set.
- Check that any new action kind in `packages/projector/src/skills.ts` is classified deliberately in `packages/projector/src/skills-governance.ts:gateActions` and in `packages/projector/src/skills-fleet.ts:withhold` rather than falling through by default.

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
- `packages/projector/omp/substrate-mesh.ts`
- `scripts/skills-sync-smoke.ts`
- `scripts/tool-capture-report.ts`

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
- `packages/projector/src/muse-capture.ts`
- `packages/projector/src/muse.ts`
- `packages/projector/src/skills-fleet.ts`
- `packages/projector/src/skills-governance.ts`
- `packages/projector/src/skills-sync.ts`
- `packages/projector/src/skills.ts`
