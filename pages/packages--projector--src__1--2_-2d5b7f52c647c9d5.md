<!-- openwiki:v1 {"module":"packages/projector/src (1/2)","sourcesHash":"ec656da6335a3d8ba260f678eeb0090793c2f6ae481ce9cfbe8f71dd672081ce","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/projector/src/agent-plugins.ts","packages/projector/src/cursor-mcp.ts","packages/projector/src/cursor.ts","packages/projector/src/dataplane-hook.ts","packages/projector/src/dataplane/client.ts","packages/projector/src/dataplane/journal.ts","packages/projector/src/dataplane/pretool.ts","packages/projector/src/dataplane/session.ts","packages/projector/src/grok.ts","packages/projector/src/muse.ts","packages/projector/src/skills-governance.ts","packages/projector/src/skills-sync.ts","packages/projector/src/skills.ts"]} -->
# packages/projector/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase projects substrate MCP, hook, plugin, and skill configuration into agent-host files and carries fail-open dataplane calls from harness hooks.

## Interface

- `packages/projector/src/agent-plugins.ts`: exports `TURN_HOOK_COMMAND`, `TURN_HOOK_TIMEOUT_SECONDS`, `TARGETS`, `Target`, `Bundle`, `claudeCodeBundle`, `grokBuildBundle`, `hermesBundle`, `primeAgentBundle`, `generateGsdCorePlugin`, `bundleFor`, `stale`, and `writeBundle`; its `import.meta.main` block parses `--target`, `--out`, and `--check`.
- `packages/projector/src/cursor-mcp.ts`: exports `cursorHome`, `defaultMcpPath`, `substrateEntry`, `ProjectionRefused`, `Plan`, and `planMcp` for planning Cursor `mcp.json` changes.
- `packages/projector/src/cursor.ts`: exports nothing in the shown source; top-level code handles `--check`, `--remove`, `--path`, and `--print-desired` for Cursor `hooks.json`.
- `packages/projector/src/dataplane-hook.ts`: exports `runDataplaneHook`, called by its `import.meta.main` block after reading stdin.
- `packages/projector/src/dataplane/client.ts`: exports `Env`, `FetchLike`, `DEFAULT_URL`, `dataplaneEnabled`, `Link`, `serverUrl`, `parseObject`, `Emitted`, `postEvent`, `callTool`, and `recordOf`.
- `packages/projector/src/dataplane/journal.ts`: exports `JournalEntry`, `JournalState`, `journalPath`, `appendJournal`, `loadJournal`, `rememberCleared`, and `takeCleared`.
- `packages/projector/src/dataplane/pretool.ts`: exports `PRE_TOOL_DEADLINE_MS`, `PendingCall`, `Verdict`, and `beforeTool`.
- `packages/projector/src/dataplane/session.ts`: exports `ReceiptStamp`, `ensureTrace`, `issueCall`, `afterReceipt`, `closeSession`, and `rotateSession`.
- `packages/projector/src/grok.ts`: exports `GROK_SURFACES`, `GrokSurface`, URL constants, `GROK_TOOL_SURFACE`, option/manifest types, `tokenEnvVarForSurface`, and `generateGrokPlugin`.
- `packages/projector/src/muse.ts`: exports `ProjectionRefused`, `SubstrateConfig`, `sha256Hex`, `substrateConfig`, `hookSource`, `assembleBundle`, `writeBundle`, and parsers `parseValidateReport`, `parseInstalledPlugins`, and `parseCapabilityStatuses`.
- `packages/projector/src/skills-governance.ts`: exports governance constants and `parseGovernanceMode`, `resolveSurfaceToken`, `usesHostJobToken`, `governanceFromEnv`, `originOf`, `parseApproved`, `fetchApproved`, `readApprovedCache`, `writeApprovedCache`, `gateActions`, `governancePaths`, `evaluateGovernance`, `governanceWarning`, and `reportGovernance`.
- `packages/projector/src/skills-sync.ts`: exports `SYNC_REFRESH_DATASET`, `refreshTarget`, `postDocsRefresh`, pending-refresh helpers, `childEnv`, `execFileRunner`, `decide`, and `runSync`.
- `packages/projector/src/skills.ts`: exports `Root`, `GROK_KNOWN_REAL`, `ROOTS`, directory constants, `Entry`, `Inventory`, `Action`, `libraryNames`, `inventory`, `activeRoots`, `sameTree`, `plan`, `apply`, `postWarning`, `ProjectOptions`, `defaultOptions`, `project`, and `main`.

## Contracts

- `packages/projector/src/agent-plugins.ts` writes template strings from its imports for MCP URL and authorization in generated bundles; `stale` reports missing or byte-different files, `--check` returns 1 for stale files, and usage errors return 2.
- `packages/projector/src/cursor-mcp.ts` refuses invalid JSON, non-object documents, non-object `mcpServers`, symlinks, non-regular files, and non-identical existing `substrate` entries; identical entries return `current`; writes use a pid-suffixed temp file, mode `0o600`, then rename.
- `packages/projector/src/cursor.ts` requires the target file to exist, rejects invalid or wrongly-shaped JSON, preserves entries without `substrate-managed: true`, updates only its own managed entries, and backs up before writing.
- `packages/projector/src/dataplane-hook.ts` returns an empty string when disabled by env, when input is not an object, when `session_id` is missing, and on caught errors; `PreToolUse` output is emitted only for a block or context verdict.
- `packages/projector/src/dataplane/client.ts` bounds requests with `AbortSignal.timeout(1500)` unless a shared signal is supplied, and `postEvent` and `callTool` return failure values instead of throwing.
- `packages/projector/src/dataplane/journal.ts` skips unparseable or wrongly-shaped journal lines, reads only complete newline-terminated appended data, and caches at most 64 parsed journals.
- `packages/projector/src/dataplane/pretool.ts` runs gate, checkpoint, and warning calls under one 2000 ms deadline signal; a pause or held mutating boundary can produce `block`, otherwise returned parts join into `context`.
- `packages/projector/src/skills-governance.ts` caps approved names at 500, caps fetched bodies at 512 KiB while reading, validates names with `SKILL_NAME_RE`, binds cache reads to origin and cache version 2, and gates only `link-new`, `backup-then-link`, and `repoint` actions.
- `packages/projector/src/skills.ts` plans symlink, repoint, backup, removal, and skip-warn actions from inventories; `apply` rechecks that entries still match the plan before changing them and writes restore lines before mutations.
- `packages/projector/src/skills-sync.ts` decides from porcelain output, branch, ancestor status, and revisions before fetching or merging; refresh delivery failures are represented as outcomes while sync decisions drive the result code.

## Connections

- `packages/projector/src/agent-plugins.ts`, `packages/projector/src/cursor-mcp.ts`, and `packages/projector/src/grok.ts` depend on MCP entry, server-name, URL-template, and authorization-template exports from `packages/projector/src/swarm-workspace.ts` where imported.
- `packages/projector/src/dataplane/client.ts` imports `resolveBearer` from `packages/cli/src/token.ts` and `envFlag` from `packages/mcp-server/src/env-flag.ts`.
- `packages/projector/src/dataplane/pretool.ts` imports binding-record helpers from `packages/cli/src/steer/binding-record.ts`, contracts from `packages/mcp-server/src/dataplane/contracts.ts`, and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/projector/src/dataplane/session.ts` imports trace helpers from `packages/observability/src/trace.ts` and dataplane contracts from `packages/mcp-server/src/dataplane/contracts.ts`.
- `packages/projector/src/skills.ts` and `packages/projector/src/skills-governance.ts` import `SKILL_NAME_RE` from `packages/mcp-server/src/skills/propose.ts`; `packages/projector/src/skills.ts` also imports governance functions from `packages/projector/src/skills-governance.ts`.
- `packages/projector/src/skills-sync.ts` imports `redact` from `packages/mcp-server/src/redact.ts`, `resolveSurfaceToken` from `packages/projector/src/skills-governance.ts`, and `project`, `defaultOptions`, and `LIBRARY_DIR` from `packages/projector/src/skills.ts`.

## Review notes

- Check generated MCP and plugin output still contains template placeholders rather than resolved token values, especially in `packages/projector/src/agent-plugins.ts`, `packages/projector/src/grok.ts`, and `packages/projector/src/muse.ts`.
- Check changes to refusal paths in `packages/projector/src/cursor-mcp.ts` and `packages/projector/src/cursor.ts` still leave foreign entries and wrongly-shaped files untouched.
- Check dataplane changes preserve empty-output behaviour for disabled, malformed, and failed cases, and that new network calls stay under the existing deadline and tool-name allowlist in `packages/projector/src/dataplane/client.ts`.
- Check governance changes do not gate actions outside the new-link kinds and do not unlink existing skills when approval data is missing.
- Check skills projection changes preserve the plan-then-recheck sequence, backup and restore writes, and mode bits for created directories and state files.

<!-- openwiki:generated -->

## Used by

- `packages/projector/omp/substrate-capture.ts`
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
- `packages/projector/src/skills-governance.ts`
- `packages/projector/src/skills-sync.ts`
- `packages/projector/src/skills.ts`
