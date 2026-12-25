<!-- openwiki:v1 {"module":"packages/projector/src","sourcesHash":"d1bb38007113be3059965b897cc38683f3112cbf605cf536d6b10a0df8bd6c3c","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/projector/src/agent-plugins.ts","packages/projector/src/cursor-mcp.ts","packages/projector/src/cursor.ts","packages/projector/src/grok.ts","packages/projector/src/muse.ts","packages/projector/src/skills-governance.ts","packages/projector/src/skills-sync.ts","packages/projector/src/skills.ts","packages/projector/src/swarm-workspace.ts","packages/projector/src/zcode.ts"]} -->
# packages/projector/src

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module projects substrate MCP entries, hooks, plugins, and skill links into agent hosts, workspaces, and local configuration files.

## Interface

- `packages/projector/src/swarm-workspace.ts` exports `SERVER`, `URL_TEMPLATE`, `AUTHORIZATION_TEMPLATE`, `RUNTIME_FILES`, `RUNTIMES`, `jsonEntry`, `tomlEntry`, `tomlBlock`, `spec`, `plan`, `apply`, `describe`, `Change`, and `ProjectionRefused`; `jsonEntry`, `SERVER`, and the templates are imported by `packages/projector/src/agent-plugins.ts` and `packages/projector/src/cursor-mcp.ts`.
- `packages/projector/src/agent-plugins.ts` exports `TARGETS`, `Target`, `Bundle`, `TURN_HOOK_COMMAND`, `TURN_HOOK_TIMEOUT_SECONDS`, `claudeCodeBundle`, `grokBuildBundle`, `hermesBundle`, `primeAgentBundle`, `generateGsdCorePlugin`, `GsdCorePluginOptions`, `bundleFor`, `stale`, and `writeBundle`, plus a CLI gated by `import.meta.main`.
- `packages/projector/src/cursor-mcp.ts` exports `cursorHome`, `defaultMcpPath`, `substrateEntry`, `Plan`, `planMcp`, and `ProjectionRefused`; `packages/projector/src/zcode.ts` exports `zcodeHome`, `defaultConfigPath`, `SERVER_KEY`, `MCP_URL`, `substrateEntry`, `isWorkspaceConfigPath`, `Plan`, `planZcode`, and `ProjectionRefused`.
- `packages/projector/src/cursor.ts` exports nothing; it runs as a top-level script.
- `packages/projector/src/grok.ts` exports `GROK_SURFACES`, `GrokSurface`, `GROK_BUILD_MCP_URL`, `GROK_BOT_GATEWAY_BASE_URL`, `GROK_MCP_SERVER`, `GROK_TOOL_SURFACE`, `GrokTool`, `GrokPluginOptions`, `GrokMcpEntry`, `GrokGatewayEntry`, `GrokPluginManifest`, `tokenEnvVarForSurface`, and `generateGrokPlugin`.
- `packages/projector/src/muse.ts` exports `ProjectionRefused`, `SubstrateConfig`, `sha256Hex`, `substrateConfig`, `hookSource`, `assembleBundle`, `writeBundle`, `ValidateReport`, `parseValidateReport`, `InstalledPlugin`, `parseInstalledPlugins`, and `parseCapabilityStatuses`.
- `packages/projector/src/skills.ts` exports `Root`, `GROK_KNOWN_REAL`, `ROOTS`, `LIBRARY_DIR`, `EXPORTS_DIR`, `BACKUP_ROOT`, `WARNED_STATE`, `Entry`, `Inventory`, `Action`, `WarningEvent`, `EmitWarning`, `libraryNames`, `inventory`, `activeRoots`, `sameTree`, `plan`, `apply`, `postWarning`, `ProjectOptions`, `defaultOptions`, `project`, and `main`; `packages/projector/src/skills-sync.ts` exports `decide`, `runSync`, `refreshTarget`, `postDocsRefresh`, `readPendingRefresh`, `writePendingRefresh`, `childEnv`, `execFileRunner`, and related types.
- `packages/projector/src/skills-governance.ts` exports `parseGovernanceMode`, `resolveSurfaceToken`, `usesHostJobToken`, `governanceFromEnv`, `originOf`, `parseApproved`, `fetchApproved`, `readApprovedCache`, `writeApprovedCache`, `gateActions`, `governancePaths`, `evaluateGovernance`, `governanceWarning`, `reportGovernance`, and constants for modes, caps, timeouts, and cache names.

## Contracts

- JSON and TOML projectors in `packages/projector/src/swarm-workspace.ts`, `packages/projector/src/cursor-mcp.ts`, and `packages/projector/src/zcode.ts` create or append a substrate entry, return `current` for a canonically equal entry, and throw `ProjectionRefused` for invalid input, non-object containers, symlink or non-regular-file targets, and a differing existing entry. `packages/projector/src/zcode.ts` additionally refuses workspace-shaped paths and requires `--token` unless removing.
- Most file-writing CLIs use exit `0` for done or current, `1` for `--check` drift, and `2` for refusal or usage errors; `packages/projector/src/agent-plugins.ts` `stale` reports missing or differing bundle files.
- `packages/projector/src/skills.ts` `plan` emits only `link-new`, `repoint`, `backup-then-link`, `remove-own-link`, and `skip-warn` actions; `apply` rechecks each target with `stillAsPlanned`, backs up identical real directories before linking, writes restore lines, and skips changed-underfoot entries.
- `packages/projector/src/skills-governance.ts` `evaluateGovernance` returns `null` in `off` mode, leaves actions unchanged in `report` mode, and in `enforce` mode `gateActions` holds only `link-new`, `backup-then-link`, and `repoint` actions for names outside the approved set. `parseApproved`, `readApprovedCache`, `fetchApproved`, and `readCapped` enforce name, size, origin, and timeout limits from the code.
- `packages/projector/src/muse.ts` `assembleBundle` throws `ProjectionRefused` if the copied redact source contains import or require lines, if its source commit cannot be read, or if the configured token string appears in any bundle file.
- `packages/projector/src/grok.ts` `generateGrokPlugin` throws on an unknown surface and otherwise returns a new manifest object per call; `grok-build` receives `mcp`, `grok-bot` receives `gateway`.

## Connections

- Internal imports connect `packages/projector/src/agent-plugins.ts` and `packages/projector/src/cursor-mcp.ts` to `packages/projector/src/swarm-workspace.ts`; `packages/projector/src/skills.ts` to `packages/projector/src/skills-governance.ts`; and `packages/projector/src/skills-sync.ts` to `packages/projector/src/skills.ts`.
- Cross-package imports shown are `SKILL_NAME_RE` and types from `packages/mcp-server/src/skills/propose.ts` and `packages/mcp-server/src/types.ts`, `redact` from `packages/mcp-server/src/redact.ts`, `isRecord` from `packages/cli/src/guards.ts`, and file paths under `packages/cli/src`, `packages/collectors/src`, and `packages/mcp-server/src/redact.ts`.
- Runtime dependencies visible in the code are `node:fs`, `node:path`, `node:os`, `node:crypto`, `node:child_process`, `node:url`, `Bun.TOML`, `Bun.CryptoHasher`, `fetch` to `/skills`, `/events`, and `/docs/merge-trigger`, `git` via `execFile` or `spawnSync`, and the Muse CLI via `spawnSync`.

## Review notes

- Check template and literal handling together: `packages/projector/src/agent-plugins.ts`, `packages/projector/src/cursor-mcp.ts`, and `packages/projector/src/swarm-workspace.ts` write placeholder strings, `packages/projector/src/grok.ts` builds a bearer template from a surface name, and `packages/projector/src/zcode.ts` writes the caller-supplied token.
- Check every new refusal path for exit code, untouched-file behaviour, backup creation, and `--check` or `--remove` behaviour in the same file.
- Check ordering and ownership filters in `packages/projector/src/skills.ts` `plan` and `apply`, especially `disableFlag`, `enableFlag`, `knownReal`, and governance-held actions.
- Check `packages/projector/src/swarm-workspace.ts` `apply` staging, directory pinning, snapshot comparison, and rollback branches when changing write logic.
- Check parser shape handling in `packages/projector/src/muse.ts` and name, origin, cache, and dedupe handling in `packages/projector/src/skills-governance.ts` when changing external response handling.

<!-- openwiki:generated -->

## Used by

- `scripts/skills-sync-smoke.ts`

## Files

- `packages/projector/src/agent-plugins.ts`
- `packages/projector/src/cursor-mcp.ts`
- `packages/projector/src/cursor.ts`
- `packages/projector/src/grok.ts`
- `packages/projector/src/muse.ts`
- `packages/projector/src/skills-governance.ts`
- `packages/projector/src/skills-sync.ts`
- `packages/projector/src/skills.ts`
- `packages/projector/src/swarm-workspace.ts`
- `packages/projector/src/zcode.ts`
