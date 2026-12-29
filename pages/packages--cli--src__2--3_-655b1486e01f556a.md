<!-- openwiki:v1 {"module":"packages/cli/src (2/3)","sourcesHash":"86c5ab9163bf5516ae4f3fba422cfcf871b458e17896828572ce27baf76f58f3","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/cli/src/lessons.ts","packages/cli/src/migration-health.ts","packages/cli/src/operations-host.ts","packages/cli/src/plugins.ts","packages/cli/src/skills.ts","packages/cli/src/spool.ts","packages/cli/src/token.ts"]} -->
# packages/cli/src (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This collection in `packages/cli/src` implements the lessons bank, migration-health check, host operations jobs, plugin presence probe, skills governance, event-spool view, and shared bearer-token resolution.

## Interface

- `packages/cli/src/lessons.ts` exports `runLessons` dispatching `add`, `ingest`, `recall`, `cite`, `digest`, and `outcome`; `httpMemory` implementing `MemoryApi`; `flushSessionLesson`, which calls `runLessons` with `ingest`; and pure helpers including `identifier`, `slugify`, `lessonSubject`, `lessonKey`, `sessionLessonKey`, `lessonBody`, `digestBody`, `citableLesson`, `citableDigest`, `outcomeRecord`, `scoreOf`, `matchScore`, `rankLessons`, `renderPriorLessons`, `parseSummary`, `placeOf`, `extractDurableFacts`, `interpret`, and `lessonsTimeout`.
- `packages/cli/src/migration-health.ts` exports `runMigrationHealth` and `MIGRATION_HEALTH_USAGE`.
- `packages/cli/src/operations-host.ts` exports `linkPlane`, `listRecords`, `flushDeployReports`, `reportDeploy`, `gateSatisfied`, `freezeCheck`, `compareReleases`, `unitsMissingFrom`, `unitDigests`, `runRestoreProof`, `executeReclaim`, `procReleasesInUse`, and `main`; as a main module it runs `main(process.argv.slice(2))`.
- `packages/cli/src/plugins.ts` exports `runPlugins`, `collectPlugins`, `defaultPluginsDeps`, `nodePluginsFs`, `PLUGIN_SURFACES`, and `PLUGINS_USAGE`; as a main module it runs `runPlugins`.
- `packages/cli/src/skills.ts` exports `runSkills` dispatching `propose`, `list`, and `approve`, plus `readSkillDir`, `expandGlob`, `skillsTimeout`, `MAX_BODY_BYTES`, `DEFAULT_TIMEOUT_MS`, and `DirRefused`.
- `packages/cli/src/spool.ts` exports `runSpool` dispatching `status` and `flush`, and `spoolStatus`.
- `packages/cli/src/token.ts` exports `resolveBearer`, `firstLine`, and `DEFAULT_TOKENS_DIR`; `plugins.ts` calls `resolveBearer` via its own `tokenPresent`.
- Callers outside this slice for `runLessons`, `runMigrationHealth`, `runSkills`, and `runSpool` are not shown.

## Contracts

- `packages/cli/src/lessons.ts` enforces `MAX_BODY` of 4000 and a 200-character subject cap via `lessonSubject`; bodies over the cap become `too-long` reports or errors rather than writes. `interpret` maps `accepted` to `recorded`/`duplicate` only when `verified_persisted === true` and `entry.id` exists, otherwise `unverified` with `id: null`; `USABLE` contains only `recorded` and `duplicate`. `writeGoverned` retries `unverified` outcomes, returns `unreachable` on `Unreachable`, and `readBackIssue` rejects empty, mismatched, or wrong-session read-backs. `rankLessons` excludes lessons covered by an active digest and non-matching items, and scores outcomes with Laplace smoothing in `scoreOf`, counting only the latest report per milestone/phase.
- `packages/cli/src/migration-health.ts` returns 2 on unknown arguments, 1 when `report.drift.length > 0`, otherwise 0; a null `applied` leaves pending migrations uncompared.
- `packages/cli/src/operations-host.ts` `main` returns 0 for `deploy-report` even on queue failure, 0/1 for `gate-ok` and `freeze-check`, 2 for unknown commands. `flushDeployReports` stops at the first report `sendDeploy` does not confirm, rewriting the spool to the unsent lines. `executeReclaim` skips targets matching `mcp-audit|volume` and release trees in use or of unknown use.
- `packages/cli/src/plugins.ts` reports only booleans and `present`/`absent`/`unknown` presence; `tokenPresent` discards the resolved value. Missing paths read `absent`, unreadable or invalid keyed JSON reads `unknown`.
- `packages/cli/src/skills.ts` `readSkillDir` throws `DirRefused` on symlinks, non-regular files, invalid UTF-8, or cumulative size over `MAX_BODY_BYTES`; `propose` refuses `--surface`, unknown flags, missing values, missing token, and batches over `PROPOSE_BATCH_MAX` before posting. Exit is 0 only for statuses in `PROPOSE_STATUSES` without errors.
- `packages/cli/src/spool.ts` accepts only `status`/`flush` with `--json` and, for `flush`, `--budget-ms` matching 1–9 digits and at least 1, clamped to 600000; other input returns 1. `status` prints counters only.
- `packages/cli/src/token.ts` `resolveBearer` checks `SUBSTRATE_TOKEN`, then `SUBSTRATE_TOKEN_FILE`, then the per-surface file, returning `null` for invalid surface names; `firstLine` returns `null` on missing, non-file, empty, oversize, or unreadable files without throwing.

## Connections

- `packages/cli/src/lessons.ts` depends on `../../projector/src/dataplane/client.ts` (`callTool`, `Link`), `../../mcp-server/src/lesson-content.ts`, `../../mcp-server/src/redact.ts`, `./args.ts`, `./guards.ts`, Node `crypto`/`fs`/`path`, and global `fetch` with `AbortSignal.timeout`.
- `packages/cli/src/migration-health.ts` depends on `bun` `SQL`, `../../mcp-server/src/index-migrations.ts`, and `../../mcp-server/src/migration-health.ts`.
- `packages/cli/src/operations-host.ts` depends on the projector dataplane client, Node `fs`/`os`/`path`, `Bun.CryptoHasher`, and dynamically imports `index-migrations.ts` from supplied release trees.
- `packages/cli/src/plugins.ts` depends on `./token.ts` and `./guards.ts`; `packages/cli/src/skills.ts` depends on `../../mcp-server/src/skills/propose.ts` and `./args.ts`; `packages/cli/src/spool.ts` depends on `../../collectors/src/emit.ts` and `../../collectors/src/spool.ts`.

## Review notes

- Check that changes to subject prefixes, `MARKERS`, or `parseBody` in `packages/cli/src/lessons.ts` keep `citableLesson`, `citableDigest`, and `outcomeRecord` mutually exclusive, and that idempotency-key inputs in `lessonKey`, `sessionLessonKey`, digest, and outcome paths are unchanged.
- Check `httpMemory` diagnostic scrubbing still redacts tokens and URL components before truncation, and that `write` still scrubs only `reason`/`remedy`/`error`, preserving `review.required`.
- Check `BankReader` legacy fallback and `MAX_PAGES` handling still surface gaps via `caveat()` and stderr.
- Check `packages/cli/src/token.ts` ordering and `packages/cli/src/plugins.ts` keyed-probe fallback rules when adding surfaces or config paths.
- Check `packages/cli/src/skills.ts` batch-size checks and response validators when changing request shapes; check `packages/cli/src/operations-host.ts` exit codes and spool-rewrite behaviour when changing report flow.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/worktree/deps.ts`
- `packages/collectors/src/claude-mem.ts`
- `packages/collectors/src/cursor-stop.ts`
- `packages/collectors/src/emit.ts`
- `packages/collectors/src/grok.ts`
- `packages/collectors/src/herdr.ts`
- `packages/collectors/src/muse.ts`
- `packages/collectors/src/plane.ts`
- `packages/mcp-server/src/dataplane/features/operations/testkit.ts`
- `packages/mcp-server/src/delta-resident.ts`
- `packages/projector/src/cursor.ts`
- `packages/projector/src/dataplane/client.ts`
- `scripts/docs-eval.ts`
- `scripts/docs-golden.ts`
- `scripts/doctor-operations.ts`
- `scripts/doctor-runtime.ts`
- `scripts/grok-connector-smoke.ts`
- `scripts/identity-check.ts`

## Files

- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/operations-host.ts`
- `packages/cli/src/plugins.ts`
- `packages/cli/src/skills.ts`
- `packages/cli/src/spool.ts`
- `packages/cli/src/token.ts`
