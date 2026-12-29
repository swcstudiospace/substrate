<!-- openwiki:v1 {"module":"packages/mcp-server/src (12/51)","sourcesHash":"0140e30e14107e084dc930fff673a0b46d339a1e7260f7399f25a9a4a9406ab2","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts","packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts","packages/mcp-server/src/docs-graph-feed-run.ts","packages/mcp-server/src/docs-graph-feed.ts"]} -->
# packages/mcp-server/src (12/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part implements docs dataset lifecycle, offline search evaluation, freshness accounting, and LightRAG graph feeding for the MCP server.

## Interface

- `packages/mcp-server/src/docs-datasets.ts` exports `SKILLS_DATASET`, `planningDatasetRegistry`, `knownDatasets`, `createVersionStore`/`recordVersion`/`latestVersion`/`latestVersionFor`, `versionsToJson`/`versionsFromJson`, `createTriggerStore`/`recordTrigger`/`triggersToJson`/`triggersFromJson`, `lightragSearchDatasets`, `pinsFromVersions`/`pinsByName`, `listDatasets`, `DIRECT_DATASET_LIST`, `DatasetListCache`, `createDataset`, `resolveDatasets`, `refreshDataset`, and `createSkillsSyncTracker`/`noteSkillsSyncFastForward`/`isSyncLive`. Within the shown sources, `packages/mcp-server/src/docs-freshness.ts` calls its version and trigger (de)serialisers.
- `packages/mcp-server/src/docs-freshness.ts` exports `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, `freshnessStateToJson`/`freshnessStateFromJson`, `planLagTransitions`, `lagWarningEvent`/`lagRecoveryEvent`, `applyLagActions`, `withDeadline`, and `LagSettler`.
- `packages/mcp-server/src/docs-eval-server.ts` exports `SERVER_EVAL_CANDIDATES`, `EVAL_HINDSIGHT_BANK`, `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, and `evalKeyOfUrl`; it constructs `Substrate` or calls `searchDocs` directly.
- `packages/mcp-server/src/docs-golden.ts` exports `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, and `searchGoldenOffline`, which calls `searchDocs`.
- `packages/mcp-server/src/docs-graph-feed.ts` exports `ensureGraphFeedLedger`, `seedGraphFeed`, `lightragDocumentId`, `pipelineState`, `probeExtractLlm`, and `runGraphFeed`. `packages/mcp-server/src/docs-graph-feed-run.ts` is an executable entrypoint with no exports; it calls `seedGraphFeed` or `runGraphFeed` based on `--seed`.

## Contracts

- `packages/mcp-server/src/docs-datasets.ts` retains five versions and twenty triggers per dataset. `recordTrigger` deduplicates on commit plus `content_sha256`, preserving the first `received_at`. `versionsFromJson` and `triggersFromJson` skip malformed rows without throwing; trigger parsing scans at most `TRIGGER_SCAN_MAX` tail rows and rejects fields over `TRIGGER_FIELD_MAX` or with unparseable `received_at`. A missing `backend` in a stored version defaults to `lightrag`; other unknown values are skipped.
- `planningDatasetRegistry` resolves each checkout with a 5 s race timeout and falls back to `checkout.key` on timeout, unreadable git data, a common directory not named `.git`, or an owner outside the repos root.
- `resolveDatasets` creates only on a name-miss unless `createOnMiss` is false, using embedding model `tei-bge-small` and chunk method `naive`, and invalidates the list source after any create attempt. Transport and HTTP failures return `{ok:false, reason}` rather than throwing. `DatasetListCache` holds a successful list for `DATASET_LIST_TTL_MS` (60 s), never holds a failure, shares one in-flight fetch, returns copies, and uses a generation counter so a fetch started before `invalidate()` does not refill the cache.
- `refreshDataset` returns `unknown-dataset` when resolution yields no id, numbers versions as `v<​max existing + 1>`, records backend `lightrag`, and emits a `docs.ingest` note event.
- `packages/mcp-server/src/docs-freshness.ts` clamps freshness and lag at zero, ignores unparseable timestamps, judges only the newest trigger by `received_at`, and treats a trigger as resolved when a retained version matches both commit and hash or the full retained history is newer than it. Thresholds of `0` disable stale and lagging judgements. `applyLagActions` persists a breach marker before emitting, sets `warned` only after successful delivery (including rejecting `stored:false` results), deletes recovery markers only after emit success, and reports failures via `LagEffects.report` instead of throwing. `LagSettler` runs at most one background pass, enforces per-dataset retry times and an emit deadline, and never blocks the caller.
- `packages/mcp-server/src/docs-graph-feed.ts` returns `unseeded` when the ledger is empty and `skipped` when the pipeline or probe reports not-ready, writing nothing in either case. Failed pages retry only below `GRAPH_FEED_MAX_ATTEMPTS` (3) with unchanged content; a run breaks on unknown document status or on `timeout`/`plane-unavailable`/`conflict` insert failures. Duplicate-content documents are recorded as `duplicate_of`, never as owned `plane_id`.

## Connections

- `packages/mcp-server/src/docs-datasets.ts` depends on `@​substrate/corpus` for `CORPUS_DATASET`, on `packages/mcp-server/src/planning/checkout.ts` for `gitLayout`, and on types from `packages/mcp-server/src/planes/docs-wire.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/config.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/docs-eval-server.ts` depends on `@​substrate/corpus`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/service.ts`, and `packages/mcp-server/src/tandem-recall.ts`.
- `packages/mcp-server/src/docs-golden.ts` depends on `packages/mcp-server/src/dataset-identity.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/docs-plane-fake.ts`, and `packages/mcp-server/src/docs-ingest.ts`.
- `packages/mcp-server/src/docs-graph-feed.ts` depends on `bun` `SQL`, `zod`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/planes/lightrag-bulk.ts`, `packages/mcp-server/src/planes/lightrag-graph.ts`, and `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/docs-graph-feed-run.ts` wires it to `packages/mcp-server/src/config.ts` env readers and `SUBSTRATE_PG_URL`.

## Review notes

- Check retention, scan-bound, and backend-default changes in `packages/mcp-server/src/docs-datasets.ts` against state-file round-trips, and cache changes against the generation and invalidate-on-failure paths.
- Check any change to matching keys (dataset name versus id, commit plus hash) in `packages/mcp-server/src/docs-datasets.ts` and `packages/mcp-server/src/docs-freshness.ts`, since pins, freshness, and lag all key off them.
- In `packages/mcp-server/src/docs-freshness.ts`, verify marker persist/emit ordering and `LagSettler` retry bookkeeping for both breach and recovery, including the corpus pseudo-dataset path.
- In `packages/mcp-server/src/docs-eval-server.ts` and `packages/mcp-server/src/docs-golden.ts`, verify dataset scoping, candidate limits, chunk ordering, and citation-to-key mapping, since fixtures assert on rank slots.
- In `packages/mcp-server/src/docs-graph-feed.ts`, verify ownership versus duplicate recording, `superseded` handling, and early-break conditions before changing insert, delete, or candidate-selection logic.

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

- `packages/mcp-server/src/docs-datasets.ts`
- `packages/mcp-server/src/docs-eval-server.ts`
- `packages/mcp-server/src/docs-freshness.ts`
- `packages/mcp-server/src/docs-golden.ts`
- `packages/mcp-server/src/docs-graph-feed-run.ts`
- `packages/mcp-server/src/docs-graph-feed.ts`
