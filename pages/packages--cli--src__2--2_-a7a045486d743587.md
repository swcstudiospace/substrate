<!-- openwiki:v1 {"module":"packages/cli/src (2/2)","sourcesHash":"71b5fcb4bdb64a48de57218b55be583a81ef3f49b70aa9098dfce3ab4342b62b","sourceSha":"2da6cab815ca282320e8af776c07edb141fb92de","sources":["packages/cli/src/lessons.ts","packages/cli/src/migration-health.ts","packages/cli/src/plugins.ts","packages/cli/src/skills.ts","packages/cli/src/spool.ts","packages/cli/src/token.ts","packages/cli/src/warehouse.ts"]} -->
# packages/cli/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements operator-facing CLI commands for the lessons bank, migration health, agent-plugin status, skill proposals, the event spool, bearer-token resolution, and the Databend warehouse.

## Interface

- `packages/cli/src/lessons.ts` exports `runLessons` dispatching `add|ingest|recall|digest|outcome`, plus `flushSessionLesson`, which re-enters `runLessons` as an `ingest`. It also exports pure helpers used by tests and callers: `extractDurableFacts`, `identifier`, `slugify`, `lessonSubject`, `normalizeText`, `lessonKey`, `sessionLessonKey`, `lessonBody`, `digestBody`, `citableLesson`, `citableDigest`, `outcomeRecord`, `scoreOf`, `queryTerms`, `matchScore`, `rankLessons`, `renderPriorLessons`, `parseSummary`, `placeOf`, `milestoneFromState`, `interpret`, `httpMemory`, `lessonsTimeout`, `lessonSourceEvent`, `readBackIssue`, and constants `MAX_BODY`, `SUBJECT`, `LESSON_OUTCOMES`, `OUTCOME_RESULTS`, `USABLE`.
- `packages/cli/src/migration-health.ts` exports `runMigrationHealth` and `MIGRATION_HEALTH_USAGE`, with injectable `MigrationHealthDeps.readApplied`/`readFixture`.
- `packages/cli/src/plugins.ts` exports `runPlugins`, `collectPlugins`, `defaultPluginsDeps`, `nodePluginsFs`, `PLUGIN_SURFACES`, `PLUGINS_USAGE`; as a main module it exits with `runPlugins`' code.
- `packages/cli/src/skills.ts` exports `runSkills`, `readSkillDir`, `expandGlob`, `skillsTimeout`, `MAX_BODY_BYTES`, `DEFAULT_TIMEOUT_MS`, `DirRefused`, `USAGE`.
- `packages/cli/src/spool.ts` exports `runSpool`, `spoolStatus`, `SPOOL_USAGE`, `SpoolStatusReport`, `SpoolDeps`.
- `packages/cli/src/token.ts` exports `resolveBearer`, `firstLine`, `DEFAULT_TOKENS_DIR`.
- `packages/cli/src/warehouse.ts` exports `runWarehouse`, `warehouseConfigFromEnv`, `warehouseDatabaseFromEnv`, `escapeWarehouseString`, `clampWarehouseLimit`, the SQL builders `buildWarehouseSearchSql`/`buildWarehouseCoverageSql`/`buildWarehouseViewCountSql`/`buildWarehouseDocsStaleSql`, `parseWarehouseRows`, and the `WAREHOUSE_TABLES`/`WAREHOUSE_VIEWS`/`WAREHOUSE_KINDS` lists.

## Contracts

- Lessons are `kind:"fact"` writes. `lessonBody`/`digestBody` must fit `MAX_BODY` (4000) and subjects the 200-character cap in `lessonSubject`, or the write is refused locally as `too-long`/`UsageError`. `interpret` maps a gate reply to a `WriteStatus`; only `recorded` and `duplicate` (in `USABLE`) carry a citable id, and only when `verified_persisted===true` with an entry id. `writeGoverned` retries `unverified` writes under the same idempotency key, and re-checks the read-back with `readBackIssue` (non-empty, normalized-equal body, matching `session_id`). Keys are sha256 over scope, source and normalized text (`lessonKey`), so scope is part of identity.
- `rankLessons` excludes lessons covered by an active digest, entries failing `lessonContentIssue`, and zero-match entries; `scoreOf` counts only the newest outcome per `milestone/phase`. `BankReader` pages by subject up to `MAX_PAGES` (50 × 100), then falls back to marker full-text search on `LegacySearch` and records the gap for `caveat()`. `recall` exits 2 and prints `recall-unavailable` when the bank cannot be read; other commands exit 1.
- `runMigrationHealth` exits 0/1/2 for no drift/drift/usage. A missing `SUBSTRATE_PG_URL` leaves `applied` null rather than fabricating pending state.
- `collectPlugins` reports only booleans and `present|absent|unknown`; the token value from `resolveBearer` is discarded. Surfaces with no known path, and the zcode keyed probe on an unreadable or non-object primary document, read `unknown`, not `absent`.
- `readSkillDir` refuses symlinks, non-regular files, invalid UTF-8 and totals over `MAX_BODY_BYTES`, naming the path. `propose` refuses unknown flags, valueless value-flags, `--surface`, missing token, duplicate skill names and batches over `PROPOSE_BATCH_MAX` before posting; 4xx is `refused`, other failures `failed`, both exit 1, usage exits 2.
- `runSpool` exits 1 only on usage errors; `flush` outcomes including `held` and `off` exit 0. `spoolStatus` exposes counts, age, caps and drop causes only.
- `firstLine` returns null for missing, non-regular, empty or oversize files and never throws. `resolveBearer` tries `SUBSTRATE_TOKEN`, then `SUBSTRATE_TOKEN_FILE`, then the tokens dir, then `~/.config/substrate/<​surface>.token`, and rejects surfaces not matching its name pattern before joining a path.
- Warehouse reads exit 0 with `state:"unconfigured"` when `DATABEND_URL` is unset, 1 when a configured warehouse fails, 2 on usage; `sync` returns the spawned script's status. Database names failing the identifier pattern fall back to `substrate_warehouse`, and search limits clamp to 1..50.

## Connections

- `packages/cli/src/lessons.ts` depends on `packages/mcp-server/src/lesson-content.ts` and `packages/mcp-server/src/redact.ts`, on `./args.ts` and `./guards.ts`, and on `fetch` to `POST /memory` for writes and JSON-RPC `tools/call` `memory_search` at `/mcp` for reads.
- `packages/cli/src/migration-health.ts` imports `Bun`'s `SQL`, `MIGRATION_STEPS` from `packages/mcp-server/src/index-store.ts`, and `analyzeMigrationHealth`/`formatMigrationHealth`/`readMigrationDigests` from `packages/mcp-server/src/migration-health.ts`.
- `packages/cli/src/plugins.ts` depends on `./token.ts` (`resolveBearer`), `./guards.ts` (`isRecord`), and home-relative config files per surface.
- `packages/cli/src/skills.ts` imports `PROPOSE_BATCH_MAX` and proposal types from `packages/mcp-server/src/skills/propose.ts`, `./args.ts`, and calls `POST /skills/propose`, `GET /skills`, `POST /skills/approve`.
- `packages/cli/src/spool.ts` imports `countSpoolDrops`, `drainEventSpool`, `openEventSpool` from `packages/collectors/src/emit.ts` and `SpoolStats` from `packages/collectors/src/spool.ts`.
- `packages/cli/src/warehouse.ts` reads `DATABEND_*`/`SUBSTRATE_DATABEND_*` env vars, posts SQL to `/v1/query/`, and spawns `scripts/databend-sync.ts` for `sync`.

## Review notes

- Lessons: check any change to subject prefixes, `MARKERS`, header fields or key derivation against stored entries, since reads parse bodies back by those exact shapes; keep diagnostics through the `diagnostic`/redaction path in `httpMemory`, and preserve the legacy-search fallback and page cap.
- Check exit-code changes per command against callers that treat 0/1/2 distinctly, especially `recall` (2) versus `digest`/`outcome` (1) on bank failure.
- Plugins: `PLUGIN_SURFACES` is a deliberate local copy of the server registry, so registry changes must be mirrored; keep zcode's primary/fallback rule (fallback only while the primary holds no servers).
- Skills and warehouse: re-check request-size caps, snake_case payload keys, SQL string/LIKE escaping and the identifier validation whenever query construction changes.
- Token and spool: verify no code path retains or prints a token value or an event body.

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
