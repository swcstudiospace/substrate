<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/48)","sourcesHash":"7a3ccdfa57d9b9bdf2ee3af1273110342d0478519cc07cd823d476ef1a9049af","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts","packages/mcp-server/src/ledger-period-archive-s3.ts","packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts","packages/mcp-server/src/ledger-source.ts","packages/mcp-server/src/legacy-env.ts","packages/mcp-server/src/lesson-content.ts","packages/mcp-server/src/lessons.ts","packages/mcp-server/src/linear.ts","packages/mcp-server/src/live-session-consumer.test-support.ts","packages/mcp-server/src/loop-actions-queue-watch.ts","packages/mcp-server/src/loop-actions-queue.ts"]} -->
# packages/mcp-server/src (25/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice implements the per-day ledger archive and its TTL gate, lesson distillation and governed writes, the Linear claim mirror client, and the Muse work-order queue with its wake signal.

## Interface

- `packages/mcp-server/src/ledger-period-archive.ts` exports `exportPeriod`, `verifyPeriod`, `verifyTtlWindow`, `restorePeriod`, `chainHeadOf`, `dayStartMs`, `ttlWindowMs`, `manifestKey`, `ArchiveManifestSchema`, `PeriodReadError`, `PERIOD_ARCHIVE_REFUSALS`, and types `PeriodArchivePorts`, `ArchiveObjectStore`, `PeriodArchiveOutcome`, `ArchiveGateWiring`. `packages/mcp-server/src/ledger-period-archive-greptime.ts` exports `greptimePeriodReader`, `ExportWindowSource`, `GreptimePeriodReadOptions`. `packages/mcp-server/src/ledger-period-archive-live.ts` exports `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring`, `periodPorts`, and types `LiveLedgerSource`, `LiveRange`, `PeriodCommand`, `PeriodCommandReport`, `ArchiveGateSettings`, `ArchiveGateDeps`; `runPeriodCommand` calls `exportPeriod`/`verifyPeriod`, and `archivePorts` wires `greptimePeriodReader`, `liveHead`, and `livePeriods` into `PeriodArchivePorts`.
- `packages/mcp-server/src/ledger-period-archive-s3.ts` exports `S3ArchiveObjectStore`, `createBunS3ArchiveStore`, `ArchiveStoreError`, `ArchiveStoreRule`. `packages/mcp-server/src/ledger-run.ts` is a top-level Bun runner: it parses a `LedgerCommand`, constructs `GreptimeClient`, and for `export-period`/`verify-period` calls `periodPorts` then `runPeriodCommand`; other branches call coverage, hour-leaf, directory archive, and verify functions from `ledger-archive.ts`.
- `packages/mcp-server/src/ledger-source.ts` exports `LedgerSource` and `resolveLedgerSource`. `packages/mcp-server/src/legacy-env.ts` exports `LegacyEnvKey` and `LEGACY_ENV_KEYS`. `packages/mcp-server/src/lesson-content.ts` exports `lessonContentIssue`, `isLessonHeader`, `isLessonSubject`, `isLessonWrite`, `lessonProse`, `lessonWriteIssue`. `packages/mcp-server/src/lessons.ts` exports `parseLessonsMode`, `distillLessons`, `writeLesson`, `writeLaneLesson`, `LESSON_SUBJECT_PREFIX`, deadline constants, and result/deps types; `writeLesson` calls `judgeWrite`, `detectContradictions`, and `governMemoryWrite`.
- `packages/mcp-server/src/linear.ts` exports `LinearClient`, `LinearError`, `LINEAR_API_URL`, `firstStartedStateId`, `firstUnstartedStateId`, `inReviewStateId`, `FreshnessAlerter`, and context/relation types. `packages/mcp-server/src/loop-actions-queue.ts` exports `ActionsQueue`, `InMemoryActionsQueueDriver`, `PostgresActionsQueueDriver`, `ActionsQueueError`, status/engine/trigger constants, and row/input/model types. `packages/mcp-server/src/loop-actions-queue-watch.ts` exports `renderWakeSignal`, `writeWakeSignal`, `refreshWakeSignal`, `watchActionsQueue`. `packages/mcp-server/src/live-session-consumer.test-support.ts` exports test doubles and helpers including `RecordingLedger`, `History`, `serveLive`, `settle`, `cleanupLiveHarness`.

## Contracts

- A period must match `YYYY-MM-DD`; `exportPeriod` and `verifyPeriod` return `invalid_period` otherwise, and `dayStartMs` returns `NaN` for non-matching input. `exportPeriod` sorts by `(ts, id)`, refuses `empty_period` when `chainHeadOf` is null, refuses `event_hash_mismatch` when any stored hash differs from `eventHash(rest)`, writes blob bytes via `blobs.put` before writing the manifest object, and returns `read_refused` only for `PeriodReadError` from `readPeriod`; other rejections propagate.
- `verifyPeriod` requires manifest presence and schema/period match, blob presence, `sha256Digest(bytes) === manifest.sha256`, strict UTF-8 NDJSON ending in newline, canonical re-encoding per line, hash and chain checks, and agreement of count, `first_seq === 1`, `last_seq === count`, and last hash with `chain_head`. With `liveHead: true` it also requires live head equality and full ordered live-vs-archive `hash`/`id`/`prev` equality. `verifyTtlWindow` refuses `live_unavailable` without `livePeriods`, collects days with `start <​ now - ttlMs`, verifies each with live comparison, applies `retentionLocked` only when that port exists, and returns the first failure code with all failing periods named.
- `greptimePeriodReader` pages `exportWindow` from day start to start+86,400,000 ms, defaults to page size 1000, `maxRows` 1,000,000, page timeout 10,000 ms, deadline 300,000 ms; exceeding `maxRows` throws `truncated`, page timeout/deadline throws `timeout`, page rejection or non-advancing cursor throws `unavailable`. `livePeriods` validates finite `fromMs <​ toMs`, requests `maxDays + 1`, throws `truncated` above the cap, and maps each row through `epochMsAnyUnit`.
- `S3ArchiveObjectStore` rejects keys failing its key pattern or containing `.`/`..` segments with `ArchiveStoreError` rule `bad_key`, prefixes validated keys, returns `null` on read only when `exists` is false, and wraps other client failures as rule `io`. `createBunS3ArchiveStore` defaults the prefix to `ledger-archive/` and puts blobs under `<​prefix>blobs/`.
- `lessonContentIssue` returns non-null for null, empty, placeholder-normalized, or clause-less title text, where content words exclude the listed stopwords and placeholders are matched after lowercasing and stripping non-alphanumerics. `writeLesson` refuses `provenance-missing` before port calls when no normalized source ids remain, returns `off` without writes in `off` mode, returns `shadow` without calling `governMemoryWrite` in `shadow` mode, and converts bounded port failures and missed deadlines into `refused` results.
- `LinearClient.graphql` applies `AbortSignal.timeout`, parses the envelope and per-query Zod schemas, and throws `LinearError` on transport, HTTP, non-JSON, GraphQL-error, missing-data, or shape failures. State helpers filter by `type` `started`/`unstarted`, sort by `position`, and throw when absent; `inReviewStateId` additionally requires name `In Review`. `updateIssue` builds a payload only from `stateId`, `addedLabelIds`, and `removedLabelIds`.
- `ActionsQueue.open` validates repo, engine, ref, head SHA, trigger, and optional `order_id`, runs the redaction scan over task, stringified evidence, and requester, and throws `bad_request` for a duplicate caller id. Claims go through the driver's conditional `claimOrder`; stale reclaim requires `stale_after_ms >= ACTIONS_CLAIM_STALE_MS` (4h). `#close` requires status `claimed` and `claimed_by === actor`. Emit failures are returned as `emit_error` rather than thrown.

## Connections

- The archive core depends on `blob-store.ts` (`BlobStore`, `BlobStoreError`, `sha256Digest`), `event.ts` (`canonicalJson`, `eventHash`, `parseStoredLine`, `StoredEvent`), `types.ts`, and `zod`. The Greptime reader depends on `greptime.ts` types and `service.ts` `rowToEvent`. The live wiring depends on `ledger-period-archive-s3.ts`, `r2.ts` (`r2RetentionProbe`), and `greptime.ts` `epochMsAnyUnit`. The S3 store depends on `blob-store-s3.ts` (`normalizePrefix`, `S3BlobStore`, `S3Like`) and `r2.ts` (`createR2Client`).
- `packages/mcp-server/src/ledger-run.ts` depends on `@​substrate/ledger` `merkleRootHex`, `config.ts`, `greptime.ts`, `ledger-archive.ts`, `ledger-period-archive-live.ts`, `service.ts`, and `redact.ts`. `lessons.ts` depends on `anda/write-admission.ts`, `event.ts`, `memory-contradiction.ts`, `memory-policy.ts`, `memory-write.ts`, and `redact.ts`. `loop-actions-queue.ts` depends on Bun `SQL` and `loop-workbook-registry.ts` `scanWorkbook`; the watcher depends on `node:fs/promises` and the queue's notify channel constant.

## Review notes

- Check that no new path returns a partial period, partial day list, or empty result on read/store failure instead of the typed errors and refusal codes above. Check blob-before-manifest ordering in `exportPeriod` and that manifest fields still derive from the sorted events.
- Check reader bounds and cursor advancement together: page timeout uses `min(callTimeoutMs, remaining)`, the overall deadline is rechecked each loop, and `maxRows` is checked after appending each page. Check S3 key validation before prefix concatenation and that `read` distinguishes absent from failed.
- Check TTL changes against the full-set live anchor, not only `chain_head`, and that `retentionLocked` absence versus rejection keeps distinct codes. Check `archiveGateWiring` still returns `{ flag: "off" }` without building stores when the gate is off, and the bucket-missing wiring carries only the named variable message.
- Check lesson changes preserve the order provenance → admission → standing-entry contradiction, the `lessons:<​lane>:<​outcome>` subject construction, and that `governance.admission` is stripped before `governMemoryWrite`. Check Linear changes keep schema-per-query parsing, per-process label caching, additive label payloads, and pagination cursor-repeat rejection in `issueRelations`.
- Check queue changes preserve conditional claim/close in both drivers, the Postgres driver's swallowed `pg_notify` failure after a landed write, status ordering in `queue`, and the watcher's coalesced refresh plus temp-file-then-rename signal write.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/ledger-period-archive-greptime.ts`
- `packages/mcp-server/src/ledger-period-archive-live.ts`
- `packages/mcp-server/src/ledger-period-archive-s3.ts`
- `packages/mcp-server/src/ledger-period-archive.ts`
- `packages/mcp-server/src/ledger-run.ts`
- `packages/mcp-server/src/ledger-source.ts`
- `packages/mcp-server/src/legacy-env.ts`
- `packages/mcp-server/src/lesson-content.ts`
- `packages/mcp-server/src/lessons.ts`
- `packages/mcp-server/src/linear.ts`
- `packages/mcp-server/src/live-session-consumer.test-support.ts`
- `packages/mcp-server/src/loop-actions-queue-watch.ts`
- `packages/mcp-server/src/loop-actions-queue.ts`
