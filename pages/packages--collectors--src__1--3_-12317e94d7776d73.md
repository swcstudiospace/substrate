<!-- openwiki:v1 {"module":"packages/collectors/src (1/3)","sourcesHash":"380f784b6724a0ab2b42b2341e44cd14125d769d9c1594e3e4714982d1ca26a6","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/collectors/src/claude-mem-db.ts","packages/collectors/src/claude-mem-map.ts","packages/collectors/src/claude-mem-plane.ts","packages/collectors/src/claude-mem-profile.ts","packages/collectors/src/claude-mem-service.ts","packages/collectors/src/claude-mem.testkit.ts","packages/collectors/src/claude-mem.ts","packages/collectors/src/cursor-stop.ts","packages/collectors/src/emit.ts","packages/collectors/src/git-context.ts","packages/collectors/src/grok-map.ts"]} -->
# packages/collectors/src (1/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/collectors/src` implements collectors and hooks that read external agent data, map it to Substrate events or memory writes, and manage local state, delivery, and operator tooling around those writes.

## Interface

- `packages/collectors/src/claude-mem-db.ts` exports `ClaudeMemDb` and `RowHead`; `ClaudeMemDb.open`, `close`, `snapshot`, `identity`, `maxId`, `headsAfter`, `headsByIds`, `editedRevisions`, `content`, and `hasSensitive` are used by `packages/collectors/src/claude-mem.ts` and `packages/collectors/src/claude-mem-plane.ts`.
- `packages/collectors/src/claude-mem-map.ts` exports `FeedName`, `FeedRow`, `Mapping`, `Route`, `TEXT_COLUMNS`, `LIST_COLUMNS`, `PLATFORM_SURFACES`, field limits, `skeleton`, `isSensitiveType`, `parseRow`, `parseProjectMap`, `repoFor`, `renderText`, `idempotencyKeyFor`, `setApprovedPlatforms`, `surfaceOfPlatform`, `forwardingSurfaces`, `routeFor`, and `mapRow`.
- `packages/collectors/src/claude-mem-plane.ts` exports `PlaneFor`, `PassFacts`, `databaseName`, `platformSurface`, `followWrite`, `flagWithheld`, `reconcileClaudeMem`, and `backfillProjects`.
- `packages/collectors/src/claude-mem.ts` exports collector state/settings types, `MAX_WAITING`, `settingsFrom`, `loadState`, `saveState`, `openState`, `verdictFor`, `pass`, and `summarise`; its executable entry supports `--once`, `--watch`, `--backfill`, and `--dry-run`.
- `packages/collectors/src/emit.ts` exports emit counters and outcomes, `postEvent`, `prepareEvent`, `parkEvent`, `recordRefusal`, spool accessors, and `drainEventSpool`; `packages/collectors/src/cursor-stop.ts` exports transcript-copy and stop-hook functions including `runStop`.
- `packages/collectors/src/git-context.ts` exports `boundedGit`, `repoSlug`, and `branchFor`; `packages/collectors/src/grok-map.ts` exports `mapGrokEvent`, `decodeSessionCwd`, and `isKnownGrokType`.
- `packages/collectors/src/claude-mem-profile.ts` and `packages/collectors/src/claude-mem-service.ts` expose profile/service helpers and executable `apply`/`check` and `plan`/`install` flows. `packages/collectors/src/claude-mem.testkit.ts` exports `scratchClaudeMem` for tests.

## Contracts

- `ClaudeMemDb.open` opens SQLite read-only, sets `busy_timeout`, verifies every required column, closes the database, and rethrows on failure; `identity` throws when the earliest `schema_versions.applied_at` is not a non-empty string.
- Database text is truncated in SQL; list columns are returned only when within the configured JSON length, otherwise they become null in the query result.
- `parseRow` rejects non-records and rows without a positive safe-integer id, finite positive epoch, or non-empty project; epochs at or beyond the representable limit are rejected.
- `mapRow` routes only mapped projects and known platforms, checks both origin and merged-into projects, withholds sensitive types and qualifying summaries, applies injection/disguise checks, and emits only `fact` writes with `trust: "agent-claimed"`.
- Collector state is version-checked on load; malformed state throws. Gate responses are classified as stored, quarantined, refused, wait, or stop, with waiting rows capped and server-stop conditions aborting the pass.
- `postEvent` returns stored, refused, or failed outcomes rather than throwing for HTTP/network failures; replay is gated on the health response advertising acceptable idempotency and writable storage.
- The Cursor hook validates conversation ids, resolves transcript realpaths under the configured root, opens files with `O_NOFOLLOW`, enforces the byte limit, and returns copy errors as reasons.

## Connections

- Uses `bun:sqlite`, Node filesystem/process/crypto modules, Substrate types and redaction/write-guard code, bearer resolution, lesson extraction, and internal `plane.ts`, `spool.ts`, `emit.ts`, and `git-context.ts` helpers.
- `packages/collectors/src/claude-mem.ts` posts memory writes to `${substrateUrl}/memory`; `packages/collectors/src/emit.ts` posts events to `/events` and probes `/healthz`.
- External data comes from claude-mem’s SQLite tables, Cursor stop envelopes/transcripts, Git remotes, Grok event objects, environment variables, systemd files, and local state/spool files.

## Review notes

- Keep required-column lists, text/list column lists, SQL projections, and the test schema aligned when claude-mem fields change.
- Check limit changes together across SQL truncation, parsing, sensitive-type detection, list parsing, and rendered-body truncation.
- Review project/platform routing for case handling, duplicate mappings, exclusions, merged projects, unknown platforms, and newly approved platforms.
- Verify any change to response classification, idempotency keys, checkpoints, waiting/revision state, or database-identity reset against duplicate and lost-write behaviour.
- Preserve redaction before event preparation, refusal logging without payload/summary, spool replay credential handling, transcript path checks, bounded Git timeout classification, and profile/service file-permission and backup behaviour.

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
