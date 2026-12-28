<!-- openwiki:v1 {"module":"packages/collectors/src (1/2)","sourcesHash":"bc885338badcbec334dfde20a120822e2fe4381ac72a8b845fbe4a203c887670","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/collectors/src/claude-mem-db.ts","packages/collectors/src/claude-mem-map.ts","packages/collectors/src/claude-mem-profile.ts","packages/collectors/src/claude-mem-service.ts","packages/collectors/src/claude-mem.testkit.ts","packages/collectors/src/claude-mem.ts","packages/collectors/src/cursor-stop.ts","packages/collectors/src/emit.ts","packages/collectors/src/git-context.ts","packages/collectors/src/grok-map.ts","packages/collectors/src/grok.ts"]} -->
# packages/collectors/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects session activity from local tools and forwards selected records to Substrate as governed events or memory writes.

## Interface

- `packages/collectors/src/claude-mem-db.ts` exports `RowHead` and `ClaudeMemDb` (`open`, `close`, `snapshot`, `identity`, `maxId`, `headsAfter`, `headsByIds`, `editedRevisions`, `content`, `hasSensitive`); `packages/collectors/src/claude-mem.ts` calls these during `pass`.
- `packages/collectors/src/claude-mem-map.ts` exports `FeedName`, `FeedRow`, `Mapping`, `Route`, `TEXT_COLUMNS`, `LIST_COLUMNS`, `EXCLUDED`, `PLATFORM_SURFACES`, `MAX_FIELD_CHARS`, `MAX_LIST_JSON_CHARS`, `MAX_TYPE_CHARS`, `MAX_TEXT_CHARS`, `skeleton`, `isSensitiveType`, `parseRow`, `parseProjectMap`, `repoFor`, `renderText`, `idempotencyKeyFor`, `routeFor`, and `mapRow`; the database layer, collector, and service installer call them.
- `packages/collectors/src/claude-mem.ts` exports `MAX_WAITING`, `TableState`, `CollectorState`, `Settings`, `Deps`, `PassReport`, `settingsFrom`, `loadState`, `saveState`, `openState`, `verdictFor`, `pass`, and `summarise`, plus a `--once`/`--watch` CLI.
- `packages/collectors/src/claude-mem-profile.ts` exports `SILENCE_WINDOW_MS`, `Profile`, `Paths`, `Finding`, `dataDirFrom`, `profileFrom`, `wantedSettings`, `applyProfile`, and `checkProfile`, plus `apply`/`check` CLI commands. `packages/collectors/src/claude-mem-service.ts` exports `repoFromOrigin`, `Discovery`, `ownedBy`, `discoverProjects`, `ServiceFiles`, `ServiceOptions`, `mergeEnv`, `withTokensDir`, and `renderService`, plus `plan`/`install` CLI commands.
- `packages/collectors/src/emit.ts` exports timeout constants, `COUNTERS_KEY`, `EmitOutcome`, `PostEventOptions`, `EmitCounters`, `emptyCounters`, `countOutcome`, `RefusalInput`/`recordRefusal`, `PreparedEvent`/`prepareEvent`, `parkEvent`, `openEventSpool`, `eventSpool`, `postEvent`, `DrainOptions`/`DrainResult`/`drainEventSpool`, `countSpoolDrops`, and replay-state test helpers; the Grok and Cursor collectors call it.
- `packages/collectors/src/git-context.ts` exports `GIT_DEADLINE_MS`, `BoundedGitResult`, `boundedGit`, `repoSlug`, and `branchFor`. `packages/collectors/src/grok-map.ts` exports `GrokEvent`, `GrokContext`, `decodeSessionCwd`, and `mapGrokEvent`; `packages/collectors/src/grok.ts` exports `REFUSAL_LOG_INTERVAL_MS`, `resetEmitRefusalLog`, `logEmitRefusal`, `grokEventKey`, `pass`, and `watchRound`.
- `packages/collectors/src/cursor-stop.ts` exports transcript constants, `StopInput`, `CopyResult`, `StopDeps`, `sessionLessonText`, `hookPaths`, `parseStopInput`, `safeConversationId`, `transcriptSource`, `copyTranscript`, and `runStop`. `packages/collectors/src/claude-mem.testkit.ts` exports `SessionFixture`, `ScratchClaudeMem`, and `scratchClaudeMem`; no caller is shown in the supplied sources.

## Contracts

- `ClaudeMemDb.open` opens SQLite read-only, sets `busy_timeout`, verifies every column in `REQUIRED`, closes the database, and rethrows on failure. `identity` throws when the first `schema_versions.applied_at` is missing or empty. Queries are fixed strings; SQL truncates names, types, fields, and lists, and `content` returns oversized list columns as absent.
- `parseRow` rejects non-records, non-positive or unsafe ids, missing projects, and unusable epochs; it normalizes seconds to milliseconds and rejects epochs beyond the stated maximum. `mapRow` always builds a `fact` request with `trust: "agent-claimed"`, strips invisible/control characters except newline and tab, truncates the body, and can return only the shown skip reasons.
- `isSensitiveType` withholds types whose skeleton contains `sensitive`, retains non-ASCII, or exceeds `MAX_TYPE_CHARS`. Routing requires a mapped origin and mapped merged destination, uses the longest project prefix, treats `-` as excluded, and rejects unlisted platforms. Summaries with no session id or a withheld session are skipped.
- Collector state accepts only version `2` with validated cursors, revisions, and waiting ids. `verdictFor` maps 200 and reusable idempotency to stored, 422/review-required to quarantined, selected client errors to refused, server-side statuses to pass-stopping, and other denials to waiting. `MAX_WAITING` caps retained rows.
- The profile and service code rejects invalid LLM URLs/models, non-object JSON settings, unmappable folder names, non-GitHub origins, duplicate project mappings, conflicting repository spellings, and environment or unit values containing specified quoting characters.
- `cursor-stop.ts` copies only regular files whose real path is under the Cursor root, opens with `O_NOFOLLOW`, enforces the byte cap, redacts before writing, and its CLI always exits 0. `emit.ts` classifies 202 as stored, 4xx as refused, and 5xx/network/timeout as failed; spool replay is gated on the health probe advertising idempotent acceptance.
- `boundedGit` uses `SIGKILL` timeouts with at most two attempts. Grok mapping drops the listed event types and allowed permission resolutions; the collector leaves a trailing partial line for a later pass.

## Connections

- These files use `bun:sqlite`, Node filesystem/process/crypto APIs, `git`, and `systemctl --user`. They import `detectInjection`, types, and redaction from `packages/mcp-server/src`, bearer and lesson helpers from `packages/cli/src`, and spool primitives from `packages/collectors/src/spool.ts`.
- Network calls go to `POST /memory`, `POST /events`, `GET /healthz`, the claude-mem worker health endpoint, and the configured model server’s `/models`. Inputs include claude-mem’s SQLite database and settings files, Grok `events.jsonl` files, Cursor stop envelopes and transcripts, environment variables, and local offset/state files.

## Review notes

- Check that `REQUIRED`, query column lists, `TEXT_COLUMNS`, and `LIST_COLUMNS` change together, including the one-extra-character type read.
- Review skeleton/confusable changes against both sensitive-type and instruction checks, and test origin, merged-project, exclusion, and platform routing separately.
- Trace cursor, revision, waiting-list, checkpoint, and dry-run state transitions for deleted, edited, refused, and temporarily denied rows.
- Verify token selection, refusal journaling, spool parking, credential-specific replay, probe caching, and health-gate changes through the real `postEvent`/`drainEventSpool` paths.
- For transcript changes, recheck path containment, symlink handling, size limits, temporary-file cleanup, hook budget division, and the always-zero exit behaviour.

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
