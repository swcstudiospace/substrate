<!-- openwiki:v1 {"module":"packages/cli/src (2/2)","sourcesHash":"19126fb679bb0141877cf0eaa5eec82929ea9e048644ab22c34abc9e73ad305f","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/cli/src/lessons.ts","packages/cli/src/migration-health.ts","packages/cli/src/plugins.ts","packages/cli/src/skills.ts","packages/cli/src/spool.ts","packages/cli/src/token.ts","packages/cli/src/warehouse.ts"]} -->
# packages/cli/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the `substrate` CLI subcommands for the lessons bank, migration health, plugin status, skill registry, event spool, bearer-token resolution, and Databend warehouse access.

## Interface

- `packages/cli/src/lessons.ts` exports `runLessons`, which dispatches `add`, `ingest`, `recall`, `digest`, and `outcome`; `flushSessionLesson`, which calls `runLessons` for session ingest; `httpMemory`, which implements the `MemoryApi` seam (`write`, `search`, `page`); and helpers including `extractDurableFacts`, `citableLesson`, `citableDigest`, `outcomeRecord`, `scoreOf`, `matchScore`, `rankLessons`, `renderPriorLessons`, `parseSummary`, `interpret`, `lessonKey`, `lessonSubject`, `lessonBody`, and `digestBody`.
- `packages/cli/src/migration-health.ts` exports `runMigrationHealth` and `MIGRATION_HEALTH_USAGE`; `packages/cli/src/plugins.ts` exports `runPlugins` (self-executing when `import.meta.main`), `collectPlugins`, `defaultPluginsDeps`, and `nodePluginsFs`; `packages/cli/src/skills.ts` exports `runSkills`, `readSkillDir`, and `expandGlob`.
- `packages/cli/src/spool.ts` exports `runSpool` and `spoolStatus`; `packages/cli/src/token.ts` exports `resolveBearer` and `firstLine`, called by `plugins.ts` for token presence; `packages/cli/src/warehouse.ts` exports `runWarehouse` plus pure helpers `warehouseConfigFromEnv`, `warehouseDatabaseFromEnv`, `buildWarehouseSearchSql`, `buildWarehouseCoverageSql`, `buildWarehouseViewCountSql`, `buildWarehouseDocsStaleSql`, `parseWarehouseRows`, `escapeWarehouseString`, and `clampWarehouseLimit`. No external CLI dispatcher is shown in the given source.

## Contracts

- `packages/cli/src/lessons.ts` refuses bodies over `MAX_BODY` (4000) and subjects over 200 characters before writing; `lessonKey` is a SHA-256 of scope, source, and whitespace-normalised text. `interpret` yields a citable id only for `recorded`/`duplicate`, which require `verified_persisted` and an entry id; `writeGoverned` retries only `unverified` writes, returns `unreachable` without retrying further writes in `add`, and validates read-back body and session. `recall` returns 2 and emits `recall-unavailable` when bank reads throw. `BankReader` caps paging at 50 pages and falls back to marker searches after `LegacySearch`, recording caveats. `digestBody` returns `null` when generated or supplied summaries exceed `MAX_BODY`.
- `packages/cli/src/migration-health.ts` returns 0 with no drift, 1 with drift, 2 on unknown arguments; missing `SUBSTRATE_PG_URL` leaves `applied` null and records unavailability instead of guessing.
- `packages/cli/src/plugins.ts` reports only token booleans; `probe` returns `unknown` for missing paths or unreadable files and `absent` for missing files, while the zcode keyed probe requires a named server object in parsed JSON and consults the fallback only when the primary holds no servers.
- `packages/cli/src/skills.ts` refuses symlinks, non-regular files, invalid UTF-8, directories over `MAX_BODY_BYTES`, duplicate basenames, `--surface`, unknown flags, and missing flag values before posting; 200 replies failing shape validation return 1, as do 4xx/5xx responses.
- `packages/cli/src/spool.ts` accepts only `status`/`flush` with whitelisted flags and a digit budget clamped to 600,000 ms; usage errors return 1 and flush returns 0 for held, partial, and completed drains. `packages/cli/src/token.ts` returns `null` for missing, non-file, empty, or unreadable token sources and rejects surfaces not matching its name pattern. `packages/cli/src/warehouse.ts` returns 0 with `state: "unconfigured"` when `DATABEND_URL` is unset, 1 when a configured warehouse is unavailable, 2 on usage errors, and propagates the sync script exit code; invalid database names fall back to the default and limits clamp to 1..50.

## Connections

- `packages/cli/src/lessons.ts` depends on `packages/mcp-server/src/lesson-content.ts` and `packages/mcp-server/src/redact.ts`, plus `./args.ts` and `./guards.ts`; it writes via `POST /memory` and reads via JSON-RPC `memory_search` on `/mcp`.
- `packages/cli/src/migration-health.ts` imports `SQL` from `bun` and `MIGRATION_STEPS`, `analyzeMigrationHealth`, `formatMigrationHealth`, and `readMigrationDigests` from `packages/mcp-server/src/`.
- `packages/cli/src/skills.ts` imports batch constants and types from `packages/mcp-server/src/skills/propose.ts` and calls `/skills/propose`, `/skills`, and `/skills/approve`.
- `packages/cli/src/spool.ts` depends on `packages/collectors/src/emit.ts` and the `SpoolStats` type from `packages/collectors/src/spool.ts`; `packages/cli/src/warehouse.ts` queries Databend over `POST /v1/query/` and spawns `scripts/databend-sync.ts` for `sync`. `packages/cli/src/token.ts` uses only Node filesystem and path APIs.

## Review notes

- Check subject prefixes, markers, header parsing, and idempotency-key inputs in `packages/cli/src/lessons.ts` together: changing any one changes deduplication, digest exclusion, or outcome attribution. Verify `httpMemory` still scrubs diagnostics without altering protocol fields or entry ids.
- Check `packages/cli/src/token.ts` ordering and `plugins.ts` discarding of resolved values whenever token resolution changes. In `packages/cli/src/warehouse.ts`, review SQL string escaping, database-name validation, and `parseWarehouseRows` shape checks before changing query builders.
- In `packages/cli/src/skills.ts`, confirm pre-post refusal paths still run before any directory read or fetch, and that batch and single-proposal size limits stay aligned with server validation.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/worktree/deps.ts`
- `packages/collectors/src/claude-mem.ts`
- `packages/collectors/src/cursor-stop.ts`
- `packages/collectors/src/emit.ts`
- `packages/collectors/src/grok.ts`
- `packages/collectors/src/herdr.ts`
- `packages/collectors/src/muse.ts`
- `packages/projector/src/cursor.ts`
- `packages/projector/src/dataplane/client.ts`
- `scripts/docs-eval.ts`
- `scripts/docs-golden.ts`
- `scripts/doctor-runtime.ts`
- `scripts/grok-connector-smoke.ts`
- `scripts/identity-check.ts`
- `scripts/parity-check.ts`
- `scripts/uat-phase0.ts`

## Files

- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/plugins.ts`
- `packages/cli/src/skills.ts`
- `packages/cli/src/spool.ts`
- `packages/cli/src/token.ts`
- `packages/cli/src/warehouse.ts`
