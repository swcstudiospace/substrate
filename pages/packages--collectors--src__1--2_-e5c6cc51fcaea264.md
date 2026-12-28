<!-- openwiki:v1 {"module":"packages/collectors/src (1/2)","sourcesHash":"3e9deefcf599133c6cdb077e691c068a141ae4f2e6b662c371f8aab7fc86ad83","sourceSha":"ad1fb0833d7063c3dccb1ed279416269294e6d86","sources":["packages/collectors/src/claude-mem-db.ts","packages/collectors/src/claude-mem-map.ts","packages/collectors/src/claude-mem-profile.ts","packages/collectors/src/claude-mem-service.ts","packages/collectors/src/claude-mem.testkit.ts","packages/collectors/src/claude-mem.ts","packages/collectors/src/cursor-stop.ts","packages/collectors/src/emit.ts","packages/collectors/src/git-context.ts","packages/collectors/src/grok-map.ts","packages/collectors/src/grok.ts"]} -->
# packages/collectors/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects agent-session activity from claude-mem, Grok, and Cursor and forwards it as governed memory or events to the substrate HTTP API.

## Interface

- `packages/collectors/src/claude-mem-db.ts` exports `ClaudeMemDb` and `RowHead`; `packages/collectors/src/claude-mem.ts` calls `open`, `snapshot`, `identity`, `maxId`, `headsAfter`, `headsByIds`, `editedRevisions`, `content`, and `hasSensitive`.
- `packages/collectors/src/claude-mem-map.ts` exports `parseRow`, `parseProjectMap`, `repoFor`, `routeFor`, `mapRow`, `renderText`, `idempotencyKeyFor`, `skeleton`, `isSensitiveType`, plus `FeedRow`, `FeedName`, `Mapping`, `Route`, column lists, platform map, and size limits. `packages/collectors/src/claude-mem.ts` uses these to prepare writes; `packages/collectors/src/claude-mem-service.ts` uses `parseProjectMap`.
- `packages/collectors/src/claude-mem.ts` exports `settingsFrom`, `loadState`, `saveState`, `openState`, `verdictFor`, `pass`, `summarise`, `MAX_WAITING`, and state/settings/report types. As a script it accepts `--once`, `--watch`, `--backfill`, and `--dry-run`.
- `packages/collectors/src/claude-mem-profile.ts` exports `profileFrom`, `wantedSettings`, `applyProfile`, `checkProfile`, `dataDirFrom`, and `SILENCE_WINDOW_MS`; its CLI provides `apply [--dry-run]` and `check`. `packages/collectors/src/claude-mem-service.ts` exports `repoFromOrigin`, `discoverProjects`, `ownedBy`, `mergeEnv`, `withTokensDir`, and `renderService`; its CLI provides `plan` and `install`.
- `packages/collectors/src/emit.ts` exports `postEvent`, `prepareEvent`, `parkEvent`, `drainEventSpool`, `recordRefusal`, `countOutcome`, `emptyCounters`, spool accessors, and timeout constants. `packages/collectors/src/grok.ts` and `packages/collectors/src/cursor-stop.ts` call `postEvent`; the Grok collector also calls `drainEventSpool`.
- `packages/collectors/src/grok-map.ts` exports `mapGrokEvent` and `decodeSessionCwd`; `packages/collectors/src/grok.ts` exports `pass`, `watchRound`, `logEmitRefusal`, `grokEventKey`, and `resetEmitRefusalLog`. `packages/collectors/src/cursor-stop.ts` exports `runStop`, `copyTranscript`, `transcriptSource`, `parseStopInput`, `safeConversationId`, `hookPaths`, and `sessionLessonText`.
- `packages/collectors/src/git-context.ts` exports `boundedGit`, `repoSlug`, and `branchFor`, used by the Grok collector and Cursor hook. `packages/collectors/src/claude-mem.testkit.ts` exports `scratchClaudeMem` for building a temporary test database.

## Contracts

- `packages/collectors/src/claude-mem-db.ts` opens SQLite read-only, sets a 5 s busy timeout, and rejects a database missing any column in `REQUIRED`. Fixed SQL strings truncate names and text in SQLite; list columns are dropped whole when they exceed the list limit.
- `packages/collectors/src/claude-mem-map.ts` returns `null` from `parseRow` for invalid id, epoch, or project; normalizes seconds versus millisecond epochs; rejects epochs beyond the representable maximum; caps fields, list items, and rendered body; and produces only `kind: "fact"` writes with `trust: "agent-claimed"`.
- Rows are skipped for withheld types, unmapped or excluded origin or merged-into projects, unknown platforms, empty rendered text, or instruction-like/disguised text as determined by the code paths in `mapRow`. Sensitive-session summaries are withheld when `withheldSessions` is supplied.
- `packages/collectors/src/claude-mem.ts` persists cursor, summary revisions, and waiting rows; caps waiting rows at `MAX_WAITING`; maps HTTP results through `verdictFor`; treats server-side stop conditions as pass-ending; and checkpoints after gate answers.
- `packages/collectors/src/emit.ts` classifies 202 as stored, 4xx as refused, and other failures as failed; `postEvent` catches transport errors. Spool replay proceeds only after the `/healthz` probe reports acceptable idempotency and writable state.
- `packages/collectors/src/cursor-stop.ts` validates conversation ids, resolves transcripts under the configured root, opens files with `O_NOFOLLOW`, checks regular-file status, enforces `MAX_TRANSCRIPT_BYTES`, writes via temporary file and rename, and `runStop` catches emit failures.
- `packages/collectors/src/git-context.ts` bounds git calls, retries timeout-shaped failures once at double timeout, caches only found repository slugs, and never caches branch results.

## Connections

- These files depend on `bun:sqlite`, Node filesystem/process/crypto APIs, `../../mcp-server/src/redact.ts`, `../../mcp-server/src/types.ts`, `../../mcp-server/src/write-guard.ts`, `../../cli/src/token.ts`, `../../cli/src/guards.ts`, `../../cli/src/lessons.ts`, and `./spool.ts`.
- Runtime inputs include claude-mem's SQLite database and settings files, Grok `events.jsonl` files under session directories, Cursor stop envelopes on stdin, git remotes, environment variables, state/offset files, and substrate endpoints `/memory`, `/events`, and `/healthz`.

## Review notes

- Check changes to SQL column lists, truncation limits, `TEXT_COLUMNS`/`LIST_COLUMNS`, and epoch handling in `packages/collectors/src/claude-mem-db.ts` and `packages/collectors/src/claude-mem-map.ts`.
- Check routing changes for origin versus merged-into project handling, project-map parsing, platform mapping, sensitive-type folding, injection checks, and idempotency inputs.
- Check state changes for cursor advancement on skip, wait, refusal, edited-summary, deleted-row, dry-run, backfill, and database-identity paths in `packages/collectors/src/claude-mem.ts`.
- Check emit changes for timeout bounds, refusal journal contents, spool parking, replay eligibility, credential separation, and dropped-entry reporting in `packages/collectors/src/emit.ts`.
- Check filesystem changes for root containment, symlink handling, size limits, file modes, temporary-file cleanup, and fail-open behavior in `packages/collectors/src/cursor-stop.ts`.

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
