<!-- openwiki:v1 {"module":"packages/cli/src (2/2)","sourcesHash":"d69a70cbd86c9500e7bf11f20d85ca7694c31b8e9739a271c11369e4bf01aeaa","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/cli/src/lessons.ts","packages/cli/src/migration-health.ts","packages/cli/src/plugins.ts","packages/cli/src/skills.ts","packages/cli/src/spool.ts","packages/cli/src/token.ts","packages/cli/src/warehouse.ts"]} -->
# packages/cli/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/cli/src` implements the `lessons`, `index migrate-health`, `plugins`, `skills`, `spool`, and `warehouse` CLI commands, plus shared bearer-token resolution.

## Interface

- `packages/cli/src/lessons.ts` exports `runLessons` dispatching `add`, `ingest`, `recall`, `digest`, and `outcome`; `flushSessionLesson` calls `runLessons` for session ingest. It also exports pure helpers `identifier`, `slugify`, `lessonSubject`, `normalizeText`, `lessonKey`, `sessionLessonKey`, `lessonBody`, `digestBody`, `extractDurableFacts`, `parseSummary`, `placeOf`, `milestoneFromState`, `citableLesson`, `citableDigest`, `outcomeRecord`, `scoreOf`, `queryTerms`, `matchScore`, `rankLessons`, `renderPriorLessons`, `interpret`, `httpMemory`, `lessonsTimeout`, `lessonSourceEvent`, `readBackIssue`, plus constants `MAX_BODY`, `SUBJECT`, `LESSON_OUTCOMES`, `OUTCOME_RESULTS`, `USABLE` and the `MemoryApi` seam.
- `packages/cli/src/migration-health.ts` exports `MIGRATION_HEALTH_USAGE` and `runMigrationHealth`, with injectable `readApplied` and `readFixture` deps.
- `packages/cli/src/plugins.ts` exports `PLUGINS_USAGE`, `PLUGIN_SURFACES`, `collectPlugins`, `runPlugins`, `nodePluginsFs`, and `defaultPluginsDeps`; it self-executes under `import.meta.main`.
- `packages/cli/src/skills.ts` exports `MAX_BODY_BYTES`, `DEFAULT_TIMEOUT_MS`, `skillsTimeout`, `DirRefused`, `readSkillDir`, `expandGlob`, `USAGE`, and `runSkills` for `propose`, `list`, and `approve`.
- `packages/cli/src/spool.ts` exports `SPOOL_USAGE`, `spoolStatus`, and `runSpool` for `status` and `flush`.
- `packages/cli/src/token.ts` exports `DEFAULT_TOKENS_DIR`, `firstLine`, and `resolveBearer`.
- `packages/cli/src/warehouse.ts` exports `WAREHOUSE_USAGE`, `WAREHOUSE_TABLES`, `WAREHOUSE_VIEWS`, `WAREHOUSE_KINDS`, `warehouseDatabaseFromEnv`, `warehouseConfigFromEnv`, `escapeWarehouseString`, `clampWarehouseLimit`, the `buildWarehouse*Sql` builders, `parseWarehouseRows`, and `runWarehouse`.

## Contracts

- `packages/cli/src/lessons.ts` refuses bodies over `MAX_BODY` (4000) and subjects that leave under 8 characters for a slug under the 200-character cap. `writeGoverned` supplies `source_event` when absent, returns `unreachable` on `Unreachable`, and retries only `unverified` outcomes up to the retry count. `interpret` maps gate replies to statuses; only `recorded` and `duplicate` are in `USABLE`. `runLessons` returns 2 on `UsageError`, `add` returns 0 only when every report is skipped or usable, `ingest` returns 1 on no durable facts, and `recall` returns 2 when the bank read throws.
- `packages/cli/src/migration-health.ts` returns 2 on unknown arguments, 1 when `report.drift` is non-empty, otherwise 0; a failing ledger read yields `applied: null`.
- `packages/cli/src/plugins.ts` returns 2 for any argument other than `--json`; `collectPlugins` reports token presence as a boolean and presence fields as `present`, `absent`, or `unknown`.
- `packages/cli/src/skills.ts` throws `DirRefused` from `readSkillDir` for symlinks, non-regular files, invalid UTF-8, and totals over `MAX_BODY_BYTES`; `propose` refuses before posting on unknown flags, missing values, missing token, duplicate skill names, and batch size over `PROPOSE_BATCH_MAX`. `expandGlob` rejects absolute patterns, backslashes, empty, `.` or `..` segments, and `**`.
- `packages/cli/src/spool.ts` returns 1 on usage errors, 0 for `status` and for every `flush` result including `held` and `off`; `flush` budget defaults to 30000 ms and is clamped to 600000 ms.
- `packages/cli/src/token.ts` resolves in order: `SUBSTRATE_TOKEN`, the `SUBSTRATE_TOKEN_FILE` file's first line, then the per-surface file. `firstLine` returns null for missing, non-regular, empty, or oversize files and never throws; an invalid surface name returns null after the env and token-file checks.
- `packages/cli/src/warehouse.ts` returns JSON with `state: "unconfigured"` and exit 0 when `DATABEND_URL` is unset, exit 1 when a configured query fails, and 2 on usage errors; `sync` returns the spawned script's exit code. Database names not matching the identifier pattern fall back to `substrate_warehouse`, limits clamp to 1..50, and search strings are escaped by `escapeWarehouseString` and `escapeLikeTerm`.

## Connections

- `packages/cli/src/lessons.ts` depends on `packages/mcp-server/src/lesson-content.ts` and `packages/mcp-server/src/redact.ts`, on `./args.ts` and `./guards.ts`, on `POST /memory` and MCP `memory_search` over `/mcp` in `httpMemory`, and on local files `.planning/STATE.md` and SUMMARY.md paths.
- `packages/cli/src/migration-health.ts` depends on `MIGRATION_STEPS` and the health helpers from `packages/mcp-server/src`, on `bun` `SQL`, and on `SUBSTRATE_PG_URL`.
- `packages/cli/src/plugins.ts` depends on `./guards.ts`, `resolveBearer` from `./token.ts`, and home-relative config paths probed through its `PluginsFs` seam.
- `packages/cli/src/skills.ts` depends on `PROPOSE_BATCH_MAX` and propose types from `packages/mcp-server/src/skills/propose.ts`, on `./args.ts`, and on `POST /skills/propose`, `GET /skills`, and `POST /skills/approve`.
- `packages/cli/src/spool.ts` depends on `packages/collectors/src/emit.ts` and `packages/collectors/src/spool.ts`.
- `packages/cli/src/warehouse.ts` depends on Databend HTTP `POST /v1/query/` and spawns `scripts/databend-sync.ts` for `sync`.

## Review notes

- Check subject construction, idempotency keys, and header parsing in `packages/cli/src/lessons.ts` together, since `lessonSubject`, `lessonKey`, `digestBody`, and the `citable*` and `outcomeRecord` parsers must agree on the same stored shapes; verify the `LegacySearch` fallback in `BankReader` still pages, caps at `MAX_PAGES`, and surfaces gaps on stderr.
- Check any change to `packages/cli/src/lessons.ts` diagnostic handling that token, URL credential, and reply-field values stay scrubbed in `httpMemory` without altering `entry.id` or the `review.required` comparison in `interpret`.
- Check `packages/cli/src/skills.ts` size accounting: `readSkillDir` counts stat sizes before reading, while `propose` re-measures the JSON payload per item and per batch, so both caps must stay aligned.
- Check `packages/cli/src/token.ts` and `packages/cli/src/plugins.ts` together for the token-file rules, since `tokenPresent` reimplements first-line reading against the injectable filesystem.
- Check `packages/cli/src/warehouse.ts` SQL builders for escaping, validated identifiers, and kind and surface filtering, and confirm view iteration and the stale-docs query still match `WAREHOUSE_TABLES` and `WAREHOUSE_VIEWS` ordering.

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
