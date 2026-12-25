<!-- openwiki:v1 {"module":"packages/collectors/src (1/2)","sourcesHash":"a1c527a633fbcaf433149404251e3202d94670d3a487d1559faa221969253b0e","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/collectors/src/claude-mem-db.ts","packages/collectors/src/claude-mem-map.ts","packages/collectors/src/claude-mem.testkit.ts","packages/collectors/src/claude-mem.ts","packages/collectors/src/cursor-stop.ts","packages/collectors/src/emit.ts","packages/collectors/src/git-context.ts","packages/collectors/src/grok-map.ts","packages/collectors/src/grok.ts","packages/collectors/src/herdr-map.ts","packages/collectors/src/herdr-state.ts"]} -->
# packages/collectors/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/collectors/src` forwards local agent-tool state — claude-mem rows, Cursor stops, Grok logs, and herdr pane snapshots — to Substrate as governed memory writes or events.

## Interface (exported names and what calls them)

- `packages/collectors/src/claude-mem-db.ts`: `ClaudeMemDb.open/close/snapshot/identity/maxId/headsAfter/headsByIds/editedRevisions/content/hasSensitive` and `RowHead`; called by `packages/collectors/src/claude-mem.ts`.
- `packages/collectors/src/claude-mem-map.ts`: `FeedName`, `FeedRow`, `Mapping`, `Route`, `TEXT_COLUMNS`, `LIST_COLUMNS`, `PLATFORM_SURFACES`, `EXCLUDED`, `MAX_FIELD_CHARS`, `MAX_LIST_JSON_CHARS`, `MAX_TEXT_CHARS`, `parseRow`, `parseProjectMap`, `repoFor`, `routeFor`, `renderText`, `idempotencyKeyFor`, `mapRow`; called by `packages/collectors/src/claude-mem.ts` and `packages/collectors/src/claude-mem-db.ts`.
- `packages/collectors/src/claude-mem.ts`: `Settings`, `Deps`, `CollectorState`, `TableState`, `PassReport`, `MAX_WAITING`, `settingsFrom`, `loadState`, `saveState`, `openState`, `verdictFor`, `pass`, `summarise`; executable via `import.meta.main`.
- `packages/collectors/src/emit.ts`: `COLLECTOR_TIMEOUT_MS`, `HOOK_TIMEOUT_MS`, `SPOOL_DRAIN_MS`, `COUNTERS_KEY`, `EmitOutcome`, `PostEventOptions`, `EmitCounters`, `emptyCounters`, `countOutcome`, `recordRefusal`, `prepareEvent`, `parkEvent`, `openEventSpool`, `eventSpool`, `postEvent`, `drainEventSpool`, `spoolProbeCacheSize`, `resetSpoolReplayState`, `countSpoolDrops`; called by `packages/collectors/src/cursor-stop.ts` and `packages/collectors/src/grok.ts`.
- `packages/collectors/src/cursor-stop.ts`: `TRANSCRIPTS_DIR`, `CURSOR_ROOT`, `MAX_TRANSCRIPT_BYTES`, `StopInput`, `CopyResult`, `StopDeps`, `sessionLessonText`, `hookPaths`, `parseStopInput`, `safeConversationId`, `transcriptSource`, `copyTranscript`, `runStop`; executable via `import.meta.main`.
- `packages/collectors/src/git-context.ts`: `GIT_DEADLINE_MS`, `BoundedGitResult`, `boundedGit`, `repoSlug`, `branchFor`; called by `packages/collectors/src/cursor-stop.ts`, `packages/collectors/src/grok.ts`, and internally.
- `packages/collectors/src/grok-map.ts`: `GrokEvent`, `GrokContext`, `decodeSessionCwd`, `mapGrokEvent`; called by `packages/collectors/src/grok.ts`.
- `packages/collectors/src/grok.ts`: `REFUSAL_LOG_INTERVAL_MS`, `resetEmitRefusalLog`, `logEmitRefusal`, `grokEventKey`, `pass`; executable via `import.meta.main`.
- `packages/collectors/src/herdr-map.ts`: `HERDR_AGENT_SURFACES`, `HERDR_UNMAPPED_AGENTS`, `HERDR_UNMAPPED`, `HerdrPane`, `HerdrEvent`, `HerdrTransition`, `normalizeWireName`, `isRelease`, `surfaceForHerdrAgent`, `transitionToEvent`, `mapHerdrEvent`.
- `packages/collectors/src/herdr-state.ts`: `HERDR_STATE_VERSION`, `HerdrPaneRecord`, `HerdrCounters`, `HerdrStateFile`, `emptyHerdrState`, `paneIdentity`, `defaultHerdrStatePath`, `loadHerdrState`, `saveHerdrState`, `graphOfPane`, `reconcile`, `commitReconcile`; calls `packages/collectors/src/herdr-map.ts`.
- `packages/collectors/src/claude-mem.testkit.ts`: `scratchClaudeMem`, `SessionFixture`, `ScratchClaudeMem` for tests.

## Contracts (invariants and failure behaviour the code enforces)

- `ClaudeMemDb.open` opens with `readonly: true`, sets `busy_timeout = 5000`, verifies every column in `REQUIRED`, closes the handle, and rethrows on any missing column or open failure. `identity()` throws when the first `schema_versions.applied_at` is not a non-empty string. `toHeads` keeps only records with safe-integer `id > 0`; `content`, list parsing, and `parseRow` drop non-records, non-finite or out-of-range epochs, empty projects, oversized list JSON, and non-string list items.
- `parseProjectMap` returns an error string for malformed or conflicting entries; `settingsFrom` returns an error string when no mapped project resolves via `repoFor`. `routeFor` skips sensitive types, unmapped origins, and unmapped merged-into projects before text is loaded; `mapRow` also skips withheld summary sessions, empty renders, and injection/disguise matches.
- `loadState` returns fresh state only on `ENOENT`; an unreadable or non-version-2 file throws. `parseTable` rejects cursors that are not `null`, `0`, or a positive safe integer, and waiting lists over `MAX_WAITING` or with non-positive ids. `saveState` writes a pid-suffixed temp file at mode `0600` and renames it.
- `verdictFor` maps 200 and 409 `idempotency.reused` to stored, 422 and 409 `review.required` to quarantined, 400/413 and permanent 403 denials to refused, 404/429/5xx to stop, and all other statuses to wait. `pass` clones state for dry runs, checkpoints after answers, and caps waiting rows per table.
- `postEvent` returns `stored`/`refused`/`failed` outcomes instead of throwing on fetch failure; `drainEventSpool` shares one in-flight pass per process. `runStop` catches envelope, copy, lesson, and emit errors and still returns a `CopyResult`; its executable path exits 0. `boundedGit` retries only deadline-shaped timeouts, once at twice the timeout. `commitReconcile` advances a pane only on stored, refused, or spooled outcomes, and blocks later transitions for an identity after a failure or skip.

## Connections (what it depends on)

`bun:sqlite` in `packages/collectors/src/claude-mem-db.ts` and `packages/collectors/src/claude-mem.testkit.ts`; `node:crypto`, `node:fs`, `node:os`, `node:path`, and `node:child_process` across the collectors. Sibling imports: `../../mcp-server/src/types.ts`, `../../mcp-server/src/redact.ts`, `../../mcp-server/src/write-guard.ts`, `../../cli/src/token.ts`, `../../cli/src/lessons.ts`, `../../cli/src/guards.ts`, plus `./spool.ts` and `./worktree-graph.ts`, whose contents were not shown.

## Review notes (what to check when it changes)

- Keep `REQUIRED` in `packages/collectors/src/claude-mem-db.ts` in sync with `TEXT_COLUMNS`/`LIST_COLUMNS` in `packages/collectors/src/claude-mem-map.ts`, and keep SQL strings fixed with bound parameters.
- Check any change to `PLATFORM_SURFACES`, `HERDR_AGENT_SURFACES`, or `HERDR_UNMAPPED_AGENTS` against the `Surface` type import.
- Verify cursor, waiting-cap, and revision handling in `packages/collectors/src/claude-mem.ts` together: `advance`, `settle`, and `keep` mutate the same `TableState`.
- Recheck realpath, `O_NOFOLLOW`, size-cap, and mode handling in `copyTranscript` when touching `packages/collectors/src/cursor-stop.ts`.
- Confirm probe gating, credential fingerprinting, and the single-flight guard in `packages/collectors/src/emit.ts` change together, since replay depends on all three.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/render-sync.ts`
- `packages/cli/src/corpus/watch-commands.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/spool.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/deps.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/fleet/src/report.ts`
- `scripts/laneb-proof.ts`

## Files

- `packages/collectors/src/claude-mem-db.ts`
- `packages/collectors/src/claude-mem-map.ts`
- `packages/collectors/src/claude-mem.testkit.ts`
- `packages/collectors/src/claude-mem.ts`
- `packages/collectors/src/cursor-stop.ts`
- `packages/collectors/src/emit.ts`
- `packages/collectors/src/git-context.ts`
- `packages/collectors/src/grok-map.ts`
- `packages/collectors/src/grok.ts`
- `packages/collectors/src/herdr-map.ts`
- `packages/collectors/src/herdr-state.ts`
