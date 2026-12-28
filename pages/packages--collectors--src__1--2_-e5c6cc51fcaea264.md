<!-- openwiki:v1 {"module":"packages/collectors/src (1/2)","sourcesHash":"b25542f6a42c3844a38fb436642dca69c96817d0b3ac9dd1bb8b40c901c59a76","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/collectors/src/claude-mem-db.ts","packages/collectors/src/claude-mem-map.ts","packages/collectors/src/claude-mem.testkit.ts","packages/collectors/src/claude-mem.ts","packages/collectors/src/cursor-stop.ts","packages/collectors/src/emit.ts","packages/collectors/src/git-context.ts","packages/collectors/src/grok-map.ts","packages/collectors/src/grok.ts","packages/collectors/src/herdr-map.ts","packages/collectors/src/herdr-state.ts"]} -->
# packages/collectors/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects activity from external agent tools, maps it to Substrate events or memory writes, and forwards it through the Substrate HTTP API with persistent progress state.

## Interface

- `packages/collectors/src/claude-mem-db.ts` exports `ClaudeMemDb` and `RowHead`; `ClaudeMemDb.open`, `close`, `snapshot`, `identity`, `maxId`, `headsAfter`, `headsByIds`, `editedRevisions`, `content`, and `hasSensitive` are called by `packages/collectors/src/claude-mem.ts`.
- `packages/collectors/src/claude-mem-map.ts` exports `FeedName`, `FeedRow`, `Mapping`, `Route`, `TEXT_COLUMNS`, `LIST_COLUMNS`, `EXCLUDED`, `PLATFORM_SURFACES`, field/list/text limits, `parseRow`, `parseProjectMap`, `repoFor`, `renderText`, `idempotencyKeyFor`, `routeFor`, and `mapRow`; these are used by the claude-mem collector and database module.
- `packages/collectors/src/claude-mem.ts` exports `TableState`, `CollectorState`, `Settings`, `Deps`, `PassReport`, `MAX_WAITING`, `settingsFrom`, `loadState`, `saveState`, `openState`, `verdictFor`, `pass`, and `summarise`; its `import.meta.main` block runs `main`.
- `packages/collectors/src/emit.ts` exports timeout constants, `COUNTERS_KEY`, `EmitOutcome`, `PostEventOptions`, `EmitCounters`, `emptyCounters`, `countOutcome`, `RefusalInput`, `recordRefusal`, `PreparedEvent`, `prepareEvent`, `parkEvent`, `postEvent`, `DrainOptions`, `DrainResult`, `drainEventSpool`, `openEventSpool`, `eventSpool`, `spoolProbeCacheSize`, `resetSpoolReplayState`, and `countSpoolDrops`; collectors and hooks call `postEvent`, and long-running collectors call `drainEventSpool`.
- `packages/collectors/src/cursor-stop.ts` exports transcript/root constants, `StopInput`, `CopyResult`, `sessionLessonText`, `StopDeps`, `hookPaths`, `parseStopInput`, `safeConversationId`, `transcriptSource`, `copyTranscript`, and `runStop`; its main block reads stdin and calls `runStop`.
- `packages/collectors/src/git-context.ts` exports `GIT_DEADLINE_MS`, `BoundedGitResult`, `boundedGit`, `repoSlug`, and `branchFor`, used by `packages/collectors/src/cursor-stop.ts` and `packages/collectors/src/grok.ts`.
- `packages/collectors/src/grok-map.ts` exports `GrokEvent`, `GrokContext`, `decodeSessionCwd`, and `mapGrokEvent`; `packages/collectors/src/grok.ts` exports `REFUSAL_LOG_INTERVAL_MS`, `resetEmitRefusalLog`, `logEmitRefusal`, `grokEventKey`, `pass`, and `watchRound`.
- `packages/collectors/src/herdr-map.ts` exports the herdr surface tables, `HerdrPane`, `HerdrEvent`, `HerdrRowId`, `HerdrTransition`, `normalizeWireName`, `isRelease`, `surfaceForHerdrAgent`, `transitionToEvent`, and `mapHerdrEvent`.
- `packages/collectors/src/herdr-state.ts` exports state types, `HERDR_STATE_VERSION`, `emptyHerdrState`, `paneIdentity`, `defaultHerdrStatePath`, `loadHerdrState`, `saveHerdrState`, `graphOfPane`, `reconcile`, and `commitReconcile`.
- `packages/collectors/src/claude-mem.testkit.ts` exports `SessionFixture`, `ScratchClaudeMem`, and `scratchClaudeMem` for building a temporary database in tests.

## Contracts

- `ClaudeMemDb.open` constructs `Database` with `readonly: true`, sets `PRAGMA busy_timeout = 5000`, verifies every column in its `REQUIRED` table map via `pragma_table_info`, closes the database, and rethrows on any failure.
- SQL strings in `packages/collectors/src/claude-mem-db.ts` are module constants; ids, limits, field limits, and list limits are passed as bound parameters. Head queries truncate name-like columns with `substr(..., 1, 500)`; content queries truncate text fields and omit list columns whose stored length exceeds the bound.
- `parseRow` returns `null` unless the id is a positive safe integer, the epoch is finite and positive, and the project is non-empty after trimming; it converts epochs below `SECONDS_CEILING` from seconds to milliseconds and rejects values above `MAX_EPOCH_MS`.
- `parseProjectMap` returns an error string for malformed entries, invalid repository slugs, or conflicting duplicate projects; `repoFor` applies the longest case-insensitive prefix match and returns `null` for excluded or unmatched projects.
- `routeFor` skips sensitive types, rows whose origin project is unmapped or excluded, rows whose merged-into project is unmapped or excluded, and platforms absent from `PLATFORM_SURFACES`; `mapRow` additionally skips summaries whose session is withheld or unlinked when a withheld-session set is supplied, empty rendered text, injection-flagged text after NFKC folding, and disguised words mixing Latin with listed look-alike letters.
- `packages/collectors/src/claude-mem.ts` persists state version `2`, validates cursors, revisions, and waiting ids on load, writes state by temporary file plus rename with mode `0o600`, caps waiting rows at `MAX_WAITING`, and classifies gate responses through `verdictFor` into stored, quarantined, refused, wait, or stop outcomes.
- `packages/collectors/src/cursor-stop.ts` requires conversation ids matching `^[A-Za-z0-9-]{8,128}$`, resolves the transcript realpath under the configured root, opens files with `O_NOFOLLOW`, checks regular-file status with `fstat`, enforces `MAX_TRANSCRIPT_BYTES`, and `runStop` catches errors around lesson flushing and emitting.
- `packages/collectors/src/grok.ts` advances offsets after stored, refused, and most failed outcomes; it rewinds to the failed line only for an unreachable failure that was neither spooled nor possibly received.
- `packages/collectors/src/herdr-state.ts` loads only version `2` state as non-first-run, counts each unmapped pane identity once via `seen_unmapped`, and `commitReconcile` blocks later transitions for an identity after a failed, skipped, or spooled-blocking outcome in the same pass.

## Connections

- `packages/collectors/src/claude-mem-db.ts` depends on `bun:sqlite` and on constants and `FeedName` from `packages/collectors/src/claude-mem-map.ts`.
- `packages/collectors/src/claude-mem-map.ts` imports `detectInjection` and shared types from sibling `mcp-server` sources and `createHash` from `node:crypto`.
- `packages/collectors/src/claude-mem.ts` imports bearer resolution from the sibling `cli` sources, redaction and types from sibling `mcp-server` sources, and uses `ClaudeMemDb` plus mapping functions from this module.
- `packages/collectors/src/emit.ts` imports guards and bearer resolution from sibling `cli` sources, redaction and event types from sibling `mcp-server` sources, and spool primitives from `packages/collectors/src/spool.ts`.
- `packages/collectors/src/cursor-stop.ts` imports lesson helpers and bearer resolution from sibling `cli` sources, redaction and event types from sibling `mcp-server` sources, `postEvent`/`HOOK_TIMEOUT_MS` from `packages/collectors/src/emit.ts`, and `boundedGit` from `packages/collectors/src/git-context.ts`.
- `packages/collectors/src/grok.ts` imports `packages/collectors/src/grok-map.ts`, `packages/collectors/src/emit.ts`, and `packages/collectors/src/git-context.ts`; `packages/collectors/src/herdr-state.ts` imports `packages/collectors/src/herdr-map.ts` and `graphIdForWorktree` from `packages/collectors/src/worktree-graph.ts`.

## Review notes

- Check that any new claude-mem column is added to `REQUIRED`, `TEXT_COLUMNS` or `LIST_COLUMNS`, the matching SQL in `packages/collectors/src/claude-mem-db.ts`, and the fixture schema in `packages/collectors/src/claude-mem.testkit.ts`.
- Check truncation and limit changes against `MAX_FIELD_CHARS`, `MAX_LIST_JSON_CHARS`, `MAX_TEXT_CHARS`, list item caps, and the SQL-side cuts, because `idempotencyKeyFor` hashes the sent body.
- Check changes to `routeFor` and `mapRow` against both project fields, platform lookup via own-property checks, sensitive-type handling for observations and summaries, and the withheld-session path.
- Check state changes against version handling, waiting-list caps, revision pruning, checkpoint calls, dry-run cloning, and database-identity resets in `packages/collectors/src/claude-mem.ts`.
- Check `packages/collectors/src/emit.ts` changes against outcome classification, refusal recording fields, prepared-event key derivation, spool parking conditions, replay probe caching, and credential-specific skip handling.
- Check `packages/collectors/src/git-context.ts` timeout classification before changing retry or caching behaviour, since `repoSlug` caches only successful slugs and `branchFor` is intentionally uncached in code structure.
- Check herdr changes against first-run seeding, `unknown` status handling, graph-change session splits, unmapped counting with own-property helpers, and outcome ordering in `commitReconcile`.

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
