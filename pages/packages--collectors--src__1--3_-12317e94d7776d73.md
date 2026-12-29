<!-- openwiki:v1 {"module":"packages/collectors/src (1/3)","sourcesHash":"192b0988a39e6659a6758c81f2514e2d86ec5af00e95f1d05ba77375ea3e032b","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/collectors/src/claude-mem-db.ts","packages/collectors/src/claude-mem-map.ts","packages/collectors/src/claude-mem-plane.ts","packages/collectors/src/claude-mem-profile.ts","packages/collectors/src/claude-mem-service.ts","packages/collectors/src/claude-mem.testkit.ts","packages/collectors/src/claude-mem.ts","packages/collectors/src/cursor-stop.ts","packages/collectors/src/emit.ts","packages/collectors/src/git-context.ts","packages/collectors/src/grok-map.ts"]} -->
# packages/collectors/src (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects claude-mem rows and other agent-session events and forwards them toward Substrate memory and event storage.

## Interface

The claude-mem path is split across `packages/collectors/src/claude-mem-db.ts`, which exports `ClaudeMemDb` and `RowHead`; `packages/collectors/src/claude-mem-map.ts`, which exports `parseRow`, `parseProjectMap`, `repoFor`, `routeFor`, `mapRow`, `renderText`, `idempotencyKeyFor`, `skeleton`, `isSensitiveType`, `surfaceOfPlatform`, `forwardingSurfaces`, `setApprovedPlatforms`, and the column, platform, and size constants; and `packages/collectors/src/claude-mem-plane.ts`, which exports `followWrite`, `flagWithheld`, `reconcileClaudeMem`, `backfillProjects`, `databaseName`, and `platformSurface`. `packages/collectors/src/claude-mem.ts` wires those together and exports `settingsFrom`, `loadState`, `saveState`, `openState`, `verdictFor`, `pass`, `summarise`, and its state and settings types, with `--once`, `--watch`, `--backfill`, and `--dry-run` handling under `import.meta.main`. `packages/collectors/src/claude-mem-profile.ts` exports `profileFrom`, `wantedSettings`, `applyProfile`, `checkProfile`, and `dataDirFrom`, and `packages/collectors/src/claude-mem-service.ts` exports `repoFromOrigin`, `discoverProjects`, `ownedBy`, `mergeEnv`, `withTokensDir`, and `renderService`, each with its own CLI entry. `packages/collectors/src/emit.ts` exports `postEvent`, `prepareEvent`, `parkEvent`, `drainEventSpool`, `recordRefusal`, `countOutcome`, and spool accessors; `packages/collectors/src/cursor-stop.ts` exports `runStop`, `copyTranscript`, `parseStopInput`, `safeConversationId`, `transcriptSource`, and `sessionLessonText`; `packages/collectors/src/git-context.ts` exports `boundedGit`, `repoSlug`, and `branchFor`; `packages/collectors/src/grok-map.ts` exports `mapGrokEvent`, `decodeSessionCwd`, and `isKnownGrokType`. `packages/collectors/src/claude-mem.testkit.ts` exports `scratchClaudeMem` for tests.

## Contracts

`ClaudeMemDb.open` in `packages/collectors/src/claude-mem-db.ts` opens with `{ readonly: true }`, sets `busy_timeout`, verifies every column in its `REQUIRED` table map, and closes and rethrows on failure; `toHeads` and `maxId` accept only safe positive integer ids. All queries there are fixed strings with bound parameters, and text is truncated in SQL via `substr`, with list columns dropped whole when over the limit. In `packages/collectors/src/claude-mem-map.ts`, `parseRow` returns `null` for a missing or invalid id, epoch, or project and converts sub-`SECONDS_CEILING` epochs from seconds; `isSensitiveType` returns true when the folded type contains `sensitive`, retains a non-ASCII character, or exceeds `MAX_TYPE_CHARS`; `routeFor` checks type, then origin project, then merged-into project, then platform, in that order; `mapRow` returns only `{ kind: "write" }` with `kind: "fact"` or a `skip` with one of its enumerated reasons, and checks injection on the raw, NFKC-folded, and skeleton views plus `isDisguised`. `parseProjectMap` returns an error string rather than a map for a malformed entry, a case-variant repository spelling, or a duplicate project. In `packages/collectors/src/claude-mem.ts`, `loadState` returns fresh state only on `ENOENT` and throws on a malformed existing file; `verdictFor` maps 200 and 409 `idempotency.reused` to `stored`, 422 and 409 `review.required` to `quarantined`, selected 400/413/403 cases to `refused`, 404/429/5xx to `stop`, and the rest to `wait`; `pass` sets `unreadable` for non-`StopPass` errors and resets table state when `identity()` changes. `postEvent` in `packages/collectors/src/emit.ts` returns `stored` only on 202, records and returns `refused` on 4xx, and returns `failed` otherwise, parking retryable failures when a spool exists. `runStop` in `packages/collectors/src/cursor-stop.ts` catches its own errors, still attempts an emit, and the CLI entry exits 0; `copyTranscript` requires the `safeConversationId` pattern, a regular file opened with `O_NOFOLLOW`, and size at or below `MAX_TRANSCRIPT_BYTES`. `boundedGit` in `packages/collectors/src/git-context.ts` distinguishes timeout, killed, and spawn-failure results by deadline proximity, and `repoSlug` caches only a found slug.

## Connections

`packages/collectors/src/claude-mem-db.ts` and `packages/collectors/src/claude-mem.testkit.ts` use `Database` from `bun:sqlite`; `packages/collectors/src/claude-mem-map.ts` imports `detectInjection` from `../../mcp-server/src/write-guard.ts` and types from `../../mcp-server/src/types.ts`; `packages/collectors/src/claude-mem.ts` imports `resolveBearer` from `../../cli/src/token.ts` and `redact` from `../../mcp-server/src/redact.ts` and calls `backfillProjects`, `reconcileClaudeMem`, `httpPlane`, and `syncIdentities`. `packages/collectors/src/claude-mem-plane.ts` imports its plane operations from `./plane.ts`, a file not shown here. `packages/collectors/src/emit.ts` imports from `./spool.ts`, `./plane.ts`, `../../cli/src/guards.ts`, `../../cli/src/token.ts`, and `../../mcp-server/src/redact.ts`; `packages/collectors/src/cursor-stop.ts` imports from `./emit.ts`, `./git-context.ts`, `./plane.ts`, `../../cli/src/lessons.ts`, and `../../cli/src/token.ts`.

## Review notes

When changing a column read, check `REQUIRED`, `TEXT_COLUMNS`, and `LIST_COLUMNS` together and the schema in `packages/collectors/src/claude-mem.testkit.ts`. When changing routing, check both branches of `repoFor` use in `routeFor` and the summary-withholding path in `mapRow`, since summaries with a null `sessionId` are withheld when a withheld set is supplied. When changing `verdictFor` or `MAX_WAITING`, re-check `forward`, `keep`, and `settle` in `packages/collectors/src/claude-mem.ts` for cursor advancement. When changing `prepareEvent`, check that redaction happens before the idempotency key and body are fixed. When changing `boundedGit`, preserve the separate timeout, killed, and spawn-failure outcomes.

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
- `packages/mcp-server/src/dataplane/features/collectors/testkit.ts`
- `packages/projector/src/tool-spool.ts`
- `scripts/laneb-proof.ts`

## Files

- `packages/collectors/src/claude-mem-db.ts`
- `packages/collectors/src/claude-mem-map.ts`
- `packages/collectors/src/claude-mem-plane.ts`
- `packages/collectors/src/claude-mem-profile.ts`
- `packages/collectors/src/claude-mem-service.ts`
- `packages/collectors/src/claude-mem.testkit.ts`
- `packages/collectors/src/claude-mem.ts`
- `packages/collectors/src/cursor-stop.ts`
- `packages/collectors/src/emit.ts`
- `packages/collectors/src/git-context.ts`
- `packages/collectors/src/grok-map.ts`
