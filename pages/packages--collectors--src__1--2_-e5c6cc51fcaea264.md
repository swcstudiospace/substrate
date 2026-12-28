<!-- openwiki:v1 {"module":"packages/collectors/src (1/2)","sourcesHash":"e730a18621fff3145cdd779e423888a289a8230d306a22c96eb9e88e09a4f9da","sourceSha":"10f9dc1a9a778a3685387548804ca8446eb5c85e","sources":["packages/collectors/src/claude-mem-db.ts","packages/collectors/src/claude-mem-map.ts","packages/collectors/src/claude-mem-profile.ts","packages/collectors/src/claude-mem-service.ts","packages/collectors/src/claude-mem.testkit.ts","packages/collectors/src/claude-mem.ts","packages/collectors/src/cursor-stop.ts","packages/collectors/src/emit.ts","packages/collectors/src/git-context.ts","packages/collectors/src/grok-map.ts","packages/collectors/src/grok.ts"]} -->
# packages/collectors/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module forwards observations, session summaries, and agent-session events from local claude-mem, Grok, and Cursor data into governed Substrate memory and events.

## Interface

- `packages/collectors/src/claude-mem-db.ts` exports `ClaudeMemDb` and `RowHead`; `ClaudeMemDb.open`, `close`, `snapshot`, `identity`, `maxId`, `headsAfter`, `headsByIds`, `editedRevisions`, `content`, and `hasSensitive` are called by `packages/collectors/src/claude-mem.ts`.
- `packages/collectors/src/claude-mem-map.ts` exports `FeedName`, `FeedRow`, `Mapping`, `Route`, `TEXT_COLUMNS`, `LIST_COLUMNS`, `EXCLUDED`, `PLATFORM_SURFACES`, field limits, `skeleton`, `isSensitiveType`, `parseRow`, `parseProjectMap`, `repoFor`, `renderText`, `idempotencyKeyFor`, `routeFor`, and `mapRow`; these are called by the claude-mem database and collector files.
- `packages/collectors/src/claude-mem.ts` exports `TableState`, `CollectorState`, `Settings`, `Deps`, `PassReport`, `MAX_WAITING`, `settingsFrom`, `loadState`, `saveState`, `openState`, `verdictFor`, `pass`, and `summarise`, and provides the `--once`, `--watch`, `--backfill`, and `--dry-run` entry point.
- `packages/collectors/src/claude-mem-profile.ts` exports `Profile`, `Paths`, `Finding`, `SILENCE_WINDOW_MS`, `dataDirFrom`, `profileFrom`, `wantedSettings`, `applyProfile`, and `checkProfile`, and provides `apply [--dry-run]` and `check` commands.
- `packages/collectors/src/claude-mem-service.ts` exports `repoFromOrigin`, `Discovery`, `ownedBy`, `discoverProjects`, `ServiceFiles`, `ServiceOptions`, `mergeEnv`, and `renderService`, and provides `plan` and `install` commands for a systemd user service.
- `packages/collectors/src/cursor-stop.ts` exports transcript limits and paths, `StopInput`, `CopyResult`, `StopDeps`, `sessionLessonText`, `hookPaths`, `parseStopInput`, `safeConversationId`, `transcriptSource`, `copyTranscript`, and `runStop`.
- `packages/collectors/src/emit.ts` exports emit timeouts, `EmitOutcome`, `PostEventOptions`, `EmitCounters`, `emptyCounters`, `countOutcome`, `recordRefusal`, `prepareEvent`, `parkEvent`, `postEvent`, `openEventSpool`, `eventSpool`, `drainEventSpool`, `countSpoolDrops`, and replay-state helpers; it is called by Grok and Cursor collectors.
- `packages/collectors/src/git-context.ts` exports `GIT_DEADLINE_MS`, `BoundedGitResult`, `boundedGit`, `repoSlug`, and `branchFor`.
- `packages/collectors/src/grok-map.ts` exports `GrokEvent`, `GrokContext`, `decodeSessionCwd`, and `mapGrokEvent`; `packages/collectors/src/grok.ts` exports `REFUSAL_LOG_INTERVAL_MS`, `resetEmitRefusalLog`, `logEmitRefusal`, `grokEventKey`, `pass`, and `watchRound`.
- `packages/collectors/src/claude-mem.testkit.ts` exports `SessionFixture`, `ScratchClaudeMem`, and `scratchClaudeMem` for tests.

## Contracts

- `ClaudeMemDb.open` opens SQLite read-only, sets a 5-second busy timeout, verifies every listed column, closes the database, and rethrows on failure; `identity` throws when no non-empty earliest `applied_at` exists.
- Database heads truncate project, session, platform, branch, and name fields in SQL; observation lists are returned only when their stored JSON length fits the configured limit, while plain text fields are truncated.
- `parseRow` rejects non-records, non-positive or unsafe ids, non-finite or non-positive epochs, and empty projects; it converts second-scale epochs to milliseconds and rejects values beyond the stated millisecond ceiling.
- `isSensitiveType` returns true when the folded type contains `sensitive`, retains a non-ASCII character, or exceeds `MAX_TYPE_CHARS`; `mapRow` also skips summaries whose session is withheld or whose summary has no session id when a withheld-session set is supplied.
- `repoFor` uses the longest case-insensitive project-prefix match and returns null for missing or `-` mappings; `routeFor` requires both origin and merged-into projects to resolve and requires a listed platform.
- `mapRow` emits only `kind: "fact"` with `trust: "agent-claimed"`, or a skip for unmapped project, unknown platform, withheld type, instruction-like content, or empty rendered text; instruction detection runs over raw, NFKC-folded, and skeleton-folded views, and mixed Latin/look-alike words are withheld.
- Collector state requires version `2`, validated cursors, revision values matching the shown numeric pattern, and at most `MAX_WAITING` waiting row ids per table; an existing unreadable or malformed state file throws.
- `verdictFor` maps 200 and reusable-idempotency 409 responses to stored, 422 and review-required 409 responses to quarantined, selected client errors to refused, and 404, 429, or 5xx responses to pass-stopping outcomes; other outcomes wait.
- `postEvent` returns stored for 202, refused for 4xx, and failed for 5xx, network errors, or timeouts; retryable failures are parked only when the spool is enabled, and `drainEventSpool` returns `off` when it is not.
- `copyTranscript` rejects invalid conversation ids, non-regular files, and inputs over the byte limit; `runStop` catches emit failures and its executable path exits 0.
- `boundedGit` kills timed-out `git` calls with `SIGKILL`, retries timed-out attempts once at twice the timeout by default, and distinguishes timeout, killed, spawn-failure, and completed results.

## Connections

- The code depends on `bun:sqlite`, Node `crypto`, `fs`, `os`, `path`, and `child_process`, and on `../../mcp-server/src/types.ts`, `../../mcp-server/src/redact.ts`, `../../mcp-server/src/write-guard.ts`, `../../cli/src/token.ts`, `../../cli/src/guards.ts`, and `../../cli/src/lessons.ts`.
- The claude-mem collector posts memory writes to `${SUBSTRATE_URL}/memory`; `emit.ts` posts events to `/events`, probes `/healthz` before replay, and uses `packages/collectors/src/spool.ts` for parked events.
- The profile and service programs read and write claude-mem settings, telemetry, worker, environment, and systemd user files under operator-selected directories.

## Review notes

- Check changes to required columns, SQL truncation limits, feed column lists, and the scratch schema together; a change in one place can make otherwise valid databases fail or rows parse differently.
- Check sensitive-type folding, confusable mappings, invisible-character removal, injection detection, project-prefix matching, and merged-into routing for fail-open paths.
- Check state-version handling, waiting-row limits, edited-summary revisions, and idempotency-key inputs before changing cursors or retries.
- Check gate-status mapping, spool replay gating, credential selection, refusal logging, and redaction before changing emit behaviour.
- Check file modes, atomic temporary-file replacement, transcript realpath and `O_NOFOLLOW` handling, hook time budgets, and Git timeout classification when changing filesystem or hook code.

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
