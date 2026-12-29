<!-- openwiki:v1 {"module":"packages/projector/src (1/2)","sourcesHash":"7c12d31bf88643f5d43e75c937ad4f7ec435c4bc5dcf109f92ea3cb1b4944b0c","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/projector/src/agent-plugins.ts","packages/projector/src/cursor-mcp.ts","packages/projector/src/cursor.ts","packages/projector/src/dataplane-hook.ts","packages/projector/src/dataplane/client.ts","packages/projector/src/dataplane/journal.ts","packages/projector/src/dataplane/pretool.ts","packages/projector/src/dataplane/session.ts","packages/projector/src/grok.ts","packages/projector/src/muse-capture.ts","packages/projector/src/muse.ts","packages/projector/src/skills-fleet.ts","packages/projector/src/skills-governance.ts","packages/projector/src/skills-sync.ts","packages/projector/src/skills.ts"]} -->
# packages/projector/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module projects substrate MCP, hook, capture, dataplane, and skills configuration into agent-host bundles and live configuration files.

## Interface

- `packages/projector/src/agent-plugins.ts` exports `TARGETS`, `Target`, `Bundle`, `TURN_HOOK_COMMAND`, `TURN_HOOK_TIMEOUT_SECONDS`, `claudeCodeBundle`, `grokBuildBundle`, `hermesBundle`, `primeAgentBundle`, `generateGsdCorePlugin`, `bundleFor`, `stale`, and `writeBundle`; as a script it requires `--target` and `--out`, with optional `--check`.
- `packages/projector/src/cursor-mcp.ts` exports `cursorHome`, `defaultMcpPath`, `substrateEntry`, `ProjectionRefused`, `Plan`, and `planMcp`. `packages/projector/src/cursor.ts` exports nothing in the shown source and executes from `process.argv`, supporting `--check`, `--remove`, `--path`, and `--print-desired`.
- `packages/projector/src/dataplane-hook.ts` exports `runDataplaneHook`; `packages/projector/src/dataplane/client.ts` exports `dataplaneEnabled`, `serverUrl`, `parseObject`, `postEvent`, `callTool`, and `recordOf`; `packages/projector/src/dataplane/journal.ts` exports `stateDir`, `journalPath`, `appendJournal`, `loadJournal`, `rememberCleared`, and `takeCleared`; `packages/projector/src/dataplane/pretool.ts` exports `beforeTool`; `packages/projector/src/dataplane/session.ts` exports `ensureTrace`, `issueCall`, `afterReceipt`, `closeSession`, and `rotateSession`.
- `packages/projector/src/grok.ts` exports `GROK_SURFACES`, URL and tool-surface constants, `tokenEnvVarForSurface`, and `generateGrokPlugin`. `packages/projector/src/muse-capture.ts` exports `runMuseCapture`. `packages/projector/src/muse.ts` exports `ProjectionRefused`, `sha256Hex`, `substrateConfig`, `hookSource`, `assembleBundle`, `writeBundle`, `parseValidateReport`, `parseInstalledPlugins`, and `parseCapabilityStatuses`.
- `packages/projector/src/skills.ts` exports `ROOTS`, path constants, `libraryNames`, `inventory`, `activeRoots`, `sameTree`, `plan`, `apply`, `postWarning`, `defaultOptions`, `project`, and `main`. `packages/projector/src/skills-governance.ts` exports governance parsing, token resolution, approved-list fetch/cache, `gateActions`, `evaluateGovernance`, `governanceWarning`, and `reportGovernance`. `packages/projector/src/skills-fleet.ts` exports `fleetFromEnv`, `withdrawalOrders`, `withhold`, and `reportFleet`. `packages/projector/src/skills-sync.ts` exports `refreshTarget`, `postDocsRefresh`, pending-refresh helpers, `childEnv`, `execFileRunner`, `decide`, and `runSync`.

## Contracts

- `packages/projector/src/agent-plugins.ts` returns exit `2` for missing or unknown target/output arguments, `1` from `--check` when `stale` finds missing or differing files, otherwise `0`; `stale` compares exact file text.
- `packages/projector/src/cursor-mcp.ts` throws `ProjectionRefused` for invalid JSON, non-object documents or `mcpServers`, symlinks, non-regular files, and a differing existing `substrate` entry; an identical entry returns `current`. Writes use a PID-suffixed temporary file, mode `0600`, then rename; existing content is first copied to `.substrate-backup`.
- `packages/projector/src/cursor.ts` exits `1` when the target is missing, invalid JSON, has the wrong shape, or has a non-list event value; it changes only entries with `substrate-managed: true`, and copies the original to `.substrate-backup` before writing.
- `packages/projector/src/dataplane-hook.ts` returns `""` when disabled, input is malformed, required fields are absent, or an exception occurs; only `PreToolUse` can produce a deny/context JSON response. `packages/projector/src/dataplane/client.ts` catches request and parse failures in `postEvent` and `callTool`, returning `{ ok: false }` or `null`.
- `packages/projector/src/dataplane/journal.ts` skips unparseable or shape-invalid lines, reads only complete newline-terminated appended data, resets cached state when the file shrinks, and caps the in-memory cache at 64 journals.
- `packages/projector/src/skills-governance.ts` treats unknown governance values as `off`; `fetchApproved` returns failure reasons instead of throwing, caps body and cache sizes, validates names with `SKILL_NAME_RE`, binds cache use to the recorded origin, and `gateActions` removes only `link-new`, `backup-then-link`, and `repoint` actions for unapproved names.
- `packages/projector/src/skills-sync.ts` decides in order: dirty tree, non-`main` branch, fetch needed, diverged history, current, or fast-forward; refusals return code `0`, failed git steps return code `1` through the shown runner logic.
- `packages/projector/src/skills.ts` rechecks each non-warning action with `stillAsPlanned` before applying it, writes restore lines before changes, verifies backup file hashes in `backUp`, and records emitted skip warnings only after `emitWarning` accepts them.

## Connections

These files import shared MCP entry construction from `packages/projector/src/swarm-workspace.ts`, guards and token/binding helpers from `packages/cli/src`, dataplane contracts, redaction, environment-flag and skill-name rules from `packages/mcp-server/src`, and trace helpers from `packages/observability/src`. They use Node filesystem, process, crypto, child-process, OS, path, and URL APIs, plus `fetch` calls to substrate `/events`, `/mcp`, `/skills`, and `/docs/merge-trigger` routes. `packages/projector/src/skills-sync.ts` calls `project` from `packages/projector/src/skills.ts`, invokes `git` through an allowlisted child environment, and `packages/projector/src/muse.ts` invokes the configured Muse binary for validate, list, inspect, install, update, and approve operations.

## Review notes

Check that template strings and imported authorization values remain placeholders rather than resolved token values, especially in `packages/projector/src/agent-plugins.ts`, `packages/projector/src/grok.ts`, and `packages/projector/src/muse.ts`. Check duplicated hook command, timeout, URL, and server-name values against their imported counterparts. Check exit-code changes, `--check` non-writing behaviour, symlink and backup handling, file modes, and atomic rename paths in the Cursor, Muse, governance-cache, pending-refresh, and skills writers. Check dataplane deadline sharing, journal offset/cache behaviour, session-close ordering, governance gating limited to new-link actions, fleet fresh-versus-cached order handling, and that `packages/projector/src/skills.ts` still refuses differing real directories and foreign links rather than replacing them.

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
