<!-- openwiki:v1 {"module":"packages/projector/src","sourcesHash":"c13a28c5bbb7b066f1e2864dc73bcd9ea7e252f57e16558eaff37ad4282a0e89","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/projector/src/agent-plugins.ts","packages/projector/src/cursor-mcp.ts","packages/projector/src/cursor.ts","packages/projector/src/grok.ts","packages/projector/src/muse.ts","packages/projector/src/skills-governance.ts","packages/projector/src/skills-sync.ts","packages/projector/src/skills.ts","packages/projector/src/swarm-workspace.ts","packages/projector/src/tool-capture-hook.ts","packages/projector/src/tool-capture.ts","packages/projector/src/zcode.ts"]} -->
# packages/projector/src

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module projects the substrate MCP connection, hooks, skills, and tool-event reporting into the config formats of external agent hosts.

Interface

- `packages/projector/src/swarm-workspace.ts` is the shared source for `SERVER`, `URL_TEMPLATE`, `AUTHORIZATION_TEMPLATE`, `jsonEntry()`, `tomlEntry()`, `tomlBlock()`, and `spec()`; it also exports `plan()`, `apply()`, `describe()`, `ProjectionRefused`, `RUNTIME_FILES`, and `RUNTIMES` for its `--spec|--plan|--check|--apply` CLI. `packages/projector/src/agent-plugins.ts` and `packages/projector/src/cursor-mcp.ts` import its entry builders.
- `packages/projector/src/agent-plugins.ts` exports `TARGETS`, `TURN_HOOK_COMMAND`, `TURN_HOOK_TIMEOUT_SECONDS`, `Bundle`, `claudeCodeBundle()`, `grokBuildBundle()`, `hermesBundle()`, `primeAgentBundle()`, `generateGsdCorePlugin()`, `bundleFor()`, `stale()`, and `writeBundle()`, plus a `--target/--out/--check` CLI.
- `packages/projector/src/cursor-mcp.ts` exports `cursorHome()`, `defaultMcpPath()`, `substrateEntry()`, `planMcp()`, `Plan`, and `ProjectionRefused`; `packages/projector/src/zcode.ts` exports the parallel `zcodeHome()`, `defaultConfigPath()`, `substrateEntry(token)`, `planZcode()`, `SERVER_KEY`, and `MCP_URL` for a `--token` CLI.
- `packages/projector/src/grok.ts` exports `GROK_SURFACES`, `GROK_TOOL_SURFACE`, `generateGrokPlugin()`, and `tokenEnvVarForSurface()` as a pure library with no CLI. `packages/projector/src/muse.ts` exports `assembleBundle()`, `writeBundle()`, `hookSource()`, `substrateConfig()`, `sha256Hex()`, and the `parseValidateReport()`/`parseInstalledPlugins()`/`parseCapabilityStatuses()` parsers, plus a `--check|--bundle-only` CLI.
- `packages/projector/src/skills.ts` exports `ROOTS`, `LIBRARY_DIR`, `libraryNames()`, `inventory()`, `plan()`, `apply()`, `postWarning()`, `project()`, `defaultOptions()`, and `main()`. `packages/projector/src/skills-governance.ts` exports `parseGovernanceMode()`, `governanceFromEnv()`, `fetchApproved()`, `parseApproved()`, `readApprovedCache()`, `gateActions()`, `evaluateGovernance()`, `governanceWarning()`, and `reportGovernance()`, which `packages/projector/src/skills.ts` calls from `planFor()`/`project()`. `packages/projector/src/skills-sync.ts` exports `decide()`, `runSync()`, `refreshTarget()`, `postDocsRefresh()`, and pending-refresh helpers, and calls `project(defaultOptions())` in its executable path.
- `packages/projector/src/tool-capture.ts` exports `captureEnabled()`, `reportToolCall()`, `repoSlug()`, and `repoOf()`; `packages/projector/src/tool-capture-hook.ts` exports `runHook()` and runs it from stdin in its executable path. `packages/projector/src/cursor.ts` exports nothing and runs as a top-level script.

Contracts

- The shared JSON/TOML entries in `packages/projector/src/swarm-workspace.ts`, `packages/projector/src/agent-plugins.ts`, `packages/projector/src/cursor-mcp.ts`, and `packages/projector/src/grok.ts` construct URL and Authorization values from template strings or fixed loopback/gateway URLs, not from a token value read at projection time. `packages/projector/src/zcode.ts` is the exception in the shown code: `substrateEntry(token)` embeds `[redacted] from the required `--token` argument, and `planZcode()` refuses a workspace-shaped path.
- `planJson()`/`planToml()`, `planMcp()`, and `planZcode()` return `current` only when the existing owned entry compares equal under a sorted-key canonical form; a differing owned entry, invalid JSON/TOML, or a non-object container throws `ProjectionRefused` and the CLI paths exit 2. Cursor and zcode writers refuse symlinked files and parent dirs, write via a pid-suffixed temp file at mode `0600`, and rename into place; existing files get a `.substrate-backup` copy before replacement.
- `packages/projector/src/swarm-workspace.ts:apply()` stages all pending files before publishing, pins directories by descriptor, publishes by `linkSync` for creates and `renameSync` for replacements, verifies identity and bytes after publishing, and on error restores only writes whose published snapshot still matches; it reports incomplete rollback instead of overwriting a changed file.
- `packages/projector/src/skills.ts:plan()` emits `link-new` only in `link` mode, `repoint` only for links resolving into `EXPORTS_DIR`, `backup-then-link` only when `sameTree()` matches, `remove-own-link` only for links resolving to the library under a disable flag, and `skip-warn` for differing dirs, foreign links, and stray real dirs. `apply()` re-checks `stillAsPlanned()`, writes `RESTORE.md` undo lines before mutating, backs up with per-file SHA-256 verification, and replaces links via a `.substrate-tmp` rename.
- `packages/projector/src/skills-governance.ts:evaluateGovernance()` returns `null` in `off` mode; `report` returns actions ungated, while `enforce` gates only `link-new`, `backup-then-link`, and `repoint` through `gateActions()`. `fetchApproved()` caps the body at `MAX_BODY_BYTES`, times out via `AbortSignal.timeout`, validates names against `SKILL_NAME_RE`, caps the set at `MAX_APPROVED`, and returns a reason instead of throwing. `readApprovedCache()` accepts only version 2, size-bounded, origin-matching cache files.
- `packages/projector/src/skills-sync.ts:decide()` refuses dirty trees, non-`main` branches, and non-ancestor histories before any merge, and merges only with `--ff-only`; policy refusals return code 0 from `runSync()`, failed git steps return code 1, and refresh failures only write stderr and update the pending-refresh file.
- `packages/projector/src/tool-capture.ts:reportToolCall()` and `packages/projector/src/skills.ts:postWarning()` catch fetch errors and return `false`; the receipt payload carries `args_digest` and `args_keys` from the contracts module rather than raw argument values. `packages/projector/src/muse.ts:assembleBundle()` throws `ProjectionRefused` when the copied redact source contains an import/require line, when the source commit is not 40 hex chars, or when a configured token string appears in any bundle file.

Connections

- `packages/projector/src/skills.ts` and `packages/projector/src/skills-governance.ts` depend on `SKILL_NAME_RE` from `packages/mcp-server/src/skills/propose.ts`; `packages/projector/src/skills.ts` also uses `EventInput`/`Surface` types from `packages/mcp-server/src/types.ts` and posts to `${SUBSTRATE_URL}/events`.
- `packages/projector/src/skills-sync.ts` depends on `redact` from `packages/mcp-server/src/redact.ts`, on `LIBRARY_DIR`, `project()`, `postWarning()`, and `defaultOptions()` from `packages/projector/src/skills.ts`, and on `resolveSurfaceToken()` from `packages/projector/src/skills-governance.ts`; its git runner passes only `PATH`, `HOME`, `GIT_TERMINAL_PROMPT`, and `GH_PROMPT_DISABLED` to children.
- `packages/projector/src/tool-capture.ts` depends on `resolveBearer` from `packages/cli/src/token.ts`, contracts and limits from `packages/mcp-server/src/dataplane/contracts.ts`, `envFlag` from `packages/mcp-server/src/env-flag.ts`, and `redact` from `packages/mcp-server/src/redact.ts`. `packages/projector/src/cursor.ts` depends on `isRecord` from `packages/cli/src/guards.ts` and builds commands pointing at `packages/cli/src/index.ts` and `packages/collectors/src/cursor-stop.ts`.
- Host-facing outputs land in fixed locations in the code: skill roots and `LIBRARY_DIR` in `packages/projector/src/skills.ts`, `~/.cursor/mcp.json` in `packages/projector/src/cursor-mcp.ts`, `~/.zcode/cli/config.json` in `packages/projector/src/zcode.ts`, and the Muse bundle dir in `packages/projector/src/muse.ts` (overridable by `MUSE_PLUGIN_DIR`).

Review notes

- Check any change to `SERVER`, `URL_TEMPLATE`, `AUTHORIZATION_TEMPLATE`, or `jsonEntry()` against every consumer at once: `packages/projector/src/agent-plugins.ts`, `packages/projector/src/cursor-mcp.ts`, and the `--spec` output of `packages/projector/src/swarm-workspace.ts` all embed the same entry.
- Check exit-code paths separately for each CLI: usage errors and refusals exit 2 in `agent-plugins.ts`, `cursor-mcp.ts`, `zcode.ts`, and `swarm-workspace.ts`, while `--check` drift exits 1 and `cursor.ts` uses exit 1 for missing or invalid files.
- Check token handling per file rather than as a module-wide rule: template-based bundles, the literal `--token` bearer in `packages/projector/src/zcode.ts`, the env-var names built in `packages/projector/src/grok.ts` and `generateGsdCorePlugin()`, and the token-contamination scan in `packages/projector/src/muse.ts:assembleBundle()` follow different constructions.
- Check governance changes against the exact gated action kinds in `gateActions()` and the planner kinds in `packages/projector/src/skills.ts:plan()`; adding a new link-creating action kind without updating `NEW_LINK_KINDS` would bypass `enforce`.
- Check symlink, identity, and rollback logic in `packages/projector/src/swarm-workspace.ts:apply()` and `packages/projector/src/skills.ts:stillAsPlanned()` together, since both guard against the target changing between planning and writing.

<!-- openwiki:generated -->

## Used by

- `packages/projector/omp/substrate-capture.ts`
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
- `packages/projector/src/tool-capture-hook.ts`
- `packages/projector/src/tool-capture.ts`
- `packages/projector/src/zcode.ts`
