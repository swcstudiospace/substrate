<!-- openwiki:v1 {"module":"packages/projector/src","sourcesHash":"9975b95a75e43eae8f32475e39fa76841dbd0288923c077ea59f1236dfd5f51b","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/projector/src/agent-plugins.ts","packages/projector/src/cursor-mcp.ts","packages/projector/src/cursor.ts","packages/projector/src/grok.ts","packages/projector/src/muse.ts","packages/projector/src/skills-governance.ts","packages/projector/src/skills-sync.ts","packages/projector/src/skills.ts","packages/projector/src/swarm-workspace.ts","packages/projector/src/zcode.ts"]} -->
# packages/projector/src

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module projects substrate MCP entries, hooks, plugins, and skills into external agent hosts, local configuration files, and per-agent skill roots.

## Interface

`packages/projector/src/swarm-workspace.ts` is the shared source for `SERVER`, `URL_TEMPLATE`, `AUTHORIZATION_TEMPLATE`, `jsonEntry()`, `tomlEntry()`, `tomlBlock()`, and `spec()`; it also exports `plan()`, `apply()`, and `describe()` for `--plan|--check|--apply` and `--spec`. `packages/projector/src/agent-plugins.ts` exports `TARGETS`, `TURN_HOOK_COMMAND`, `TURN_HOOK_TIMEOUT_SECONDS`, `claudeCodeBundle()`, `grokBuildBundle()`, `hermesBundle()`, `primeAgentBundle()`, `generateGsdCorePlugin()`, `bundleFor()`, `stale()`, and `writeBundle()`, called by its `--target/--out [--check]` CLI. `packages/projector/src/cursor-mcp.ts` and `packages/projector/src/zcode.ts` export `planMcp()`/`planZcode()`, `substrateEntry()`, path helpers, and `ProjectionRefused` for their `--check|--remove|--path|--print-desired` CLIs. `packages/projector/src/grok.ts` exports `GROK_SURFACES`, URL constants, `GROK_TOOL_SURFACE`, `tokenEnvVarForSurface()`, and pure `generateGrokPlugin()`. `packages/projector/src/muse.ts` exports `ProjectionRefused`, `sha256Hex()`, `substrateConfig()`, `hookSource()`, `assembleBundle()`, `writeBundle()`, and `parseValidateReport()`/`parseInstalledPlugins()`/`parseCapabilityStatuses()` for `--check|--bundle-only` and install/update. `packages/projector/src/cursor.ts` has no exports; its CLI edits Cursor `hooks.json` and supports `--check`, `--remove`, `--path`, and `--print-desired`. `packages/projector/src/skills.ts` exports `ROOTS`, `LIBRARY_DIR`, `libraryNames()`, `inventory()`, `activeRoots()`, `sameTree()`, `plan()`, `apply()`, `postWarning()`, `project()`, and `main()`. `packages/projector/src/skills-governance.ts` exports mode parsing, token resolution, `fetchApproved()`, cache read/write, `gateActions()`, `evaluateGovernance()`, and `reportGovernance()`. `packages/projector/src/skills-sync.ts` exports `refreshTarget()`, `postDocsRefresh()`, pending-refresh helpers, `childEnv()`, `decide()`, and `runSync()`.

## Contracts

Bundles and workspace entries write literal `${SUBSTRATE_URL}/mcp` and template authorization values, never interpolated token values, except `packages/projector/src/zcode.ts`, which writes the caller-supplied `--token` literally, and `packages/projector/src/muse.ts`, which refuses a bundle containing `SUBSTRATE_TOKEN`. JSON/TOML projectors throw `ProjectionRefused` on invalid input, non-object containers, symlinked paths, non-regular files, or a differing existing owned entry; identical entries return `current`. `packages/projector/src/cursor.ts` exits 1 when the target file is missing or malformed, preserves foreign entries, and rewrites only entries marked `substrate-managed`. `packages/projector/src/skills.ts` refuses an empty library, creates links atomically via temporary symlink plus rename, backs up byte-identical real directories after hash verification, and leaves differing directories or foreign links as `skip-warn`. Governance `off` bypasses fetching; `report` does not gate actions; `enforce` holds only `link-new`, `backup-then-link`, and `repoint`, never unlinks, caps response and cache sizes, validates names with `SKILL_NAME_RE`, and falls back only to an origin-matching version-2 cache. `packages/projector/src/skills-sync.ts` refuses dirty trees, non-`main` branches, and non-fast-forward history; refresh failures do not change its exit code. Exit codes recur as 0 current/done, 1 `--check` drift, 2 usage or refusal, with file-specific exceptions in `packages/projector/src/cursor.ts` and `packages/projector/src/muse.ts`.

## Connections

Most projectors import `jsonEntry`, `SERVER`, and templates from `packages/projector/src/swarm-workspace.ts`. `packages/projector/src/skills.ts` and `packages/projector/src/skills-governance.ts` import `SKILL_NAME_RE` from `packages/mcp-server/src/skills/propose.ts` and types from `packages/mcp-server/src/types.ts`; `packages/projector/src/skills-sync.ts` imports `redact` from `packages/mcp-server/src/redact.ts` and calls `project()` from `packages/projector/src/skills.ts`. `packages/projector/src/cursor.ts` imports `isRecord` from `packages/cli/src/guards.ts` and references the CLI and `packages/collectors/src/cursor-stop.ts`. `packages/projector/src/muse.ts` reads `packages/mcp-server/src/redact.ts` and shells out to git and the Muse binary.

## Review notes

Check that template strings, server names, hook commands, and timeouts stay aligned with their import sources; that every new write path refuses symlinks and differing owned entries instead of overwriting; that backups are written before mutation; that governance gating changes only new-link actions; and that `--check` paths perform no writes, including cache and pending-state files.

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
