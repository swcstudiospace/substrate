<!-- openwiki:v1 {"module":"packages/collectors/src (1/2)","sourcesHash":"9b77b2d4d27c223f780e2eb3917e93e7f1903d5b9e581f9d165f13ef14b4e6dc","sourceSha":"730bb1c7f6bdce0e499e5326c3d2f24893dc08a3","sources":["packages/collectors/src/claude-mem-db.ts","packages/collectors/src/claude-mem-map.ts","packages/collectors/src/claude-mem-profile.ts","packages/collectors/src/claude-mem-service.ts","packages/collectors/src/claude-mem.testkit.ts","packages/collectors/src/claude-mem.ts","packages/collectors/src/cursor-stop.ts","packages/collectors/src/emit.ts","packages/collectors/src/git-context.ts","packages/collectors/src/grok-map.ts","packages/collectors/src/grok.ts"]} -->
# packages/collectors/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/collectors/src` collects records from claude-mem, Grok Build, and Cursor sessions and forwards selected records to Substrate over HTTP.

## Interface

`claude-mem-db.ts` exports `ClaudeMemDb` (`open`, `snapshot`, `identity`, `maxId`, `headsAfter`, `headsByIds`, `editedRevisions`, `content`, `hasSensitive`, `close`) and `RowHead`, both used by `claude-mem.ts`. `claude-mem-map.ts` exports `FeedName`, `FeedRow`, `Mapping`, `Route`, `TEXT_COLUMNS`, `LIST_COLUMNS`, `EXCLUDED`, `PLATFORM_SURFACES`, field limits, `skeleton`, `isSensitiveType`, `parseRow`, `parseProjectMap`, `repoFor`, `renderText`, `idempotencyKeyFor`, `routeFor`, and `mapRow`, called by `claude-mem-db.ts` and `claude-mem.ts`. `claude-mem.ts` exports collector state and settings types, `settingsFrom`, `loadState`, `saveState`, `openState`, `verdictFor`, `pass`, and `summarise`, and its executable handles `--once`, `--watch`, `--backfill`, and `--dry-run`. `claude-mem-profile.ts` exports `Profile`, `Paths`, `Finding`, `SILENCE_WINDOW_MS`, `dataDirFrom`, `profileFrom`, `wantedSettings`, `applyProfile`, and `checkProfile`, with executable `apply [--dry-run]` and `check` modes. `claude-mem-service.ts` exports `repoFromOrigin`, `ownedBy`, `discoverProjects`, `mergeEnv`, and `renderService`, with executable `plan` and `install` modes. `claude-mem.testkit.ts` exports `scratchClaudeMem` and its fixture types. `cursor-stop.ts` exports transcript constants, `sessionLessonText`, `hookPaths`, `parseStopInput`, `safeConversationId`, `transcriptSource`, `copyTranscript`, and `runStop`, and reads a stop envelope from stdin when run directly. `emit.ts` exports `COLLECTOR_TIMEOUT_MS`, `HOOK_TIMEOUT_MS`, `SPOOL_DRAIN_MS`, counters, refusal recording, spool access, `prepareEvent`, `parkEvent`, `postEvent`, `drainEventSpool`, and `countSpoolDrops`. `git-context.ts` exports `GIT_DEADLINE_MS`, `boundedGit`, `repoSlug`, and `branchFor`. `grok-map.ts` exports `decodeSessionCwd` and `mapGrokEvent`; `grok.ts` exports refusal-log helpers, `grokEventKey`, `pass`, and `watchRound`, and runs `--once` or `--watch` passes when executed.

## Contracts

`claude-mem-db.ts` opens SQLite read-only, requires every listed column to exist, filters invalid row heads, cuts name and text values in SQL, and returns empty maps or lists for empty id sets. `claude-mem-map.ts` returns `null` for rows without a safe positive id, finite positive epoch, or project; converts second-based epochs below a threshold to milliseconds; drops invalid or oversized JSON lists; trims and caps text; and returns machine-distinguished `write` or `skip` results. Routing rejects sensitive types, unmapped or excluded projects in either the origin or merged project, and unknown platforms. `mapRow` also withholds qualifying summaries and rows flagged by its injection or disguise checks. `claude-mem.ts` validates saved state, caps waiting rows at `MAX_WAITING`, treats specified gate answers as stored, quarantined, refused, waiting, or pass-stopping, and checkpoints after gate answers. `claude-mem-profile.ts` rejects malformed profile URLs and models, refuses to treat non-object settings files as empty, and reports individual check findings rather than collapsing them. `claude-mem-service.ts` rejects unrenderable project maps, empty discoveries, unsafe environment values, and paths containing quoting-sensitive characters. `cursor-stop.ts` rejects conversation ids outside its pattern, transcript paths whose real path is outside the configured root, non-regular files, and oversized transcripts; `runStop` catches emit and lesson failures and still returns its copy result. `emit.ts` converts HTTP outcomes into stored, refused, or failed results and catches transport errors. `boundedGit` distinguishes completion, spawn failure, external termination, and timeout after bounded attempts.

## Connections

These files depend on `bun:sqlite`, Node filesystem, process, path, child-process, crypto, and fetch APIs. Internal dependencies shown include `claude-mem-map.ts` using `detectInjection` from `../../mcp-server/src/write-guard.ts`; `claude-mem.ts` using bearer resolution, redaction, and Substrate types; `cursor-stop.ts` using lessons, bearer resolution, redaction, event posting, and `boundedGit`; `emit.ts` using guards, bearer resolution, redaction, event types, and spool types and helpers from `spool.ts`; and `grok.ts` using `emit.ts`, `git-context.ts`, guards, and Grok mapping. External systems reached are claude-mem's SQLite database, worker and model-server HTTP endpoints, git, systemd's user manager, and Substrate `/memory`, `/events`, and `/healthz` endpoints.

## Review notes

Check fixed SQL strings and bound parameters in `claude-mem-db.ts`, especially any new column added consistently to required-column lists, queries, fixtures, and parsing. Review changes to `skeleton`, confusable mappings, list limits, and routing order in `claude-mem-map.ts` against both observation and summary paths. In `claude-mem.ts`, verify cursor, revision, waiting-list, dry-run, and database-identity transitions together, and preserve checkpoint ordering relative to gate answers. In `claude-mem-profile.ts` and `claude-mem-service.ts`, check atomic replacement, backup behavior, environment merging, owner and folder-collision filtering, and exit codes. In `cursor-stop.ts`, re-check real-path containment, descriptor-based opening, redacted copying, budget division, and stdin timeout behavior. In `emit.ts`, verify refusal recording, spool parking eligibility, replay credential handling, health-probe caching, drain reporting, and drop counting. In `git-context.ts`, test timeout classification and cache behavior separately for missing origins, unborn branches, and slow or missing git.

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
- `packages/collectors/src/claude-mem-profile.ts`
- `packages/collectors/src/claude-mem-service.ts`
- `packages/collectors/src/claude-mem.testkit.ts`
- `packages/collectors/src/claude-mem.ts`
- `packages/collectors/src/cursor-stop.ts`
- `packages/collectors/src/emit.ts`
- `packages/collectors/src/git-context.ts`
- `packages/collectors/src/grok-map.ts`
- `packages/collectors/src/grok.ts`
