<!-- openwiki:v1 {"module":"packages/mcp-server/src (12/52)","sourcesHash":"0140e30e14107e084dc930fff673a0b46d339a1e7260f7399f25a9a4a9406ab2","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts","packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts","packages/mcp-server/src/docs-graph-feed-run.ts","packages/mcp-server/src/docs-graph-feed.ts"]} -->
# packages/mcp-server/src (12/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module manages LightRAG document datasets and their version history, evaluates docs search offline, reports ingest freshness, and feeds changed indexed pages to the knowledge graph.

## Interface

- `packages/mcp-server/src/docs-datasets.ts` exports `SKILLS_DATASET`, `planningDatasetRegistry`, `knownDatasets`, `DATASET_VERSION_RETENTION`, `createVersionStore`, `recordVersion`, `latestVersion`, `latestVersionFor`, `lightragSearchDatasets`, `pinsFromVersions`, `pinsByName`, `versionsToJson`, `versionsFromJson`, `DATASET_TRIGGER_RETENTION`, `TRIGGER_SCAN_MAX`, `TRIGGER_FIELD_MAX`, `createTriggerStore`, `recordTrigger`, `triggersToJson`, `triggersFromJson`, `listDatasets`, `DatasetListSource`, `DIRECT_DATASET_LIST`, `DATASET_LIST_TTL_MS`, `DatasetListCache`, `createDataset`, `resolveDatasets`, `refreshDataset`, `createSkillsSyncTracker`, `noteSkillsSyncFastForward`, and `isSyncLive`.
- `packages/mcp-server/src/docs-freshness.ts` exports `GAUGE_FRESHNESS_SECONDS`, `GAUGE_TRIGGER_LAG_SECONDS`, `CORPUS_FRESHNESS_DATASET`, `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, `createFreshnessState`, `freshnessStateToJson`, `freshnessStateFromJson`, `planLagTransitions`, `lagWarningEvent`, `lagRecoveryEvent`, `applyLagActions`, `LAG_RETRY_MS`, `TRIGGER_RECORD_DEADLINE_MS`, `LAG_EMIT_DEADLINE_MS`, `withDeadline`, and `LagSettler`.
- `packages/mcp-server/src/docs-eval-server.ts` exports `SERVER_EVAL_CANDIDATES`, `EVAL_HINDSIGHT_BANK`, `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, and `evalKeyOfUrl`; `packages/mcp-server/src/docs-golden.ts` exports `GOLDEN_SOURCE_HOST`, `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, and `searchGoldenOffline`.
- `packages/mcp-server/src/docs-graph-feed.ts` exports `GRAPH_FEED_MAX_ATTEMPTS`, `GRAPH_FEED_PROBE_TIMEOUT_MS`, `ensureGraphFeedLedger`, `seedGraphFeed`, `lightragDocumentId`, `pipelineState`, `probeExtractLlm`, and `runGraphFeed`; `packages/mcp-server/src/docs-graph-feed-run.ts` is its executable entry point.

## Contracts

- `planningDatasetRegistry` resolves each checkout to `basename(owner)` only when `dirname(owner)` equals the repos root, otherwise to `checkout.key`; `ownerOf` returns `null` on unreadable layout or a common directory not named `.git`, and `datasetOfCheckout` races it against 5000 ms. `knownDatasets` and `lightragSearchDatasets` deduplicate and sort.
- `recordVersion` keeps the last 5 versions per dataset (`DATASET_VERSION_RETENTION`); `recordTrigger` keeps 20, preserving the first `received_at` for a repeated commit and hash. `versionsFromJson` skips rows with non-string fields or a backend other than `lightrag`/`index`/absent; `triggersFromJson` reads only named datasets via `Object.hasOwn`, scans at most 80 tail rows, rejects empty or over-200-character fields and unparseable `received_at`, and keeps 20.
- `pinsFromVersions` and `pinsByName` return only the newest version matching the requested `backend`; `refreshDataset` assigns `v<​max existing vN + 1>` with `backend: "lightrag"`. `resolveDatasets` reuses a name match, returns `id: null` on a miss when `createOnMiss === false`, and otherwise calls `createDataset` with model `tei-bge-small` and chunk method `naive`, then invalidates the list source. Transport and HTTP failures return `{ ok: false, reason }` rather than throwing.
- `DatasetListCache` holds a successful list for 60000 ms, returns copies, shares one in-flight fetch, drops the hold on failure or `invalidate()`, and uses a generation counter so a fetch started before invalidation does not refill the hold.
- `evaluateFreshness` omits datasets with neither version nor trigger, clamps negative age to 0, marks `stale` only when `maxAgeHours > 0`, and treats a trigger as resolved (`trigger_lag_seconds: 0`) when a retained version matches both commit and hash or when the full retained history is newer than the trigger. `corpusFreshnessRow` returns `null` for `maxAgeS === 0`, missing input, or unparseable input.
- `applyLagActions` persists a breach marker before emitting and sets `warned` only after success; `deliver` treats a resolved `stored: false` as failure. `LagSettler.settle` starts at most one background pass, skips datasets inside their retry interval, and bounds each emit by deadline. `withDeadline` unrefs and clears its timer.
- `runGraphFeed` returns `unseeded` when `doc_graph_feed` is empty, `skipped` when `pipeline()` or `probe()` returns non-null, retries a failed row with unchanged content only below 3 attempts, breaks on `timeout`, `plane-unavailable`, or `conflict`, and records `duplicate_of` instead of `plane_id` for a `duplicate-content` result it does not own. `docs-graph-feed-run.ts` exits without feeding unless `--seed` is passed or the feed setting is on, and throws when `SUBSTRATE_PG_URL` or the LightRAG config is missing.

## Connections

- `packages/mcp-server/src/docs-datasets.ts` depends on `planes/docs-wire.ts`, `docs-search.ts`, `config.ts`, `planning/checkout.ts`, `planning/config.ts`, `planning/index.ts`, and `@​substrate/corpus` (`CORPUS_DATASET`).
- `packages/mcp-server/src/docs-freshness.ts` depends on `docs-datasets.ts` and `types.ts`. `packages/mcp-server/src/docs-eval-server.ts` depends on `@​substrate/corpus`, `config.ts`, `docs-search.ts`, `planes/lightrag.ts`, `service.ts`, and `tandem-recall.ts`. `packages/mcp-server/src/docs-golden.ts` depends on `dataset-identity.ts`, `docs-search.ts`, `docs-plane-fake.ts`, and `docs-ingest.ts`.
- `packages/mcp-server/src/docs-graph-feed.ts` depends on `bun:SQL`, `zod`, `config.ts`, `planes/lightrag.ts`, `planes/lightrag-bulk.ts`, `planes/lightrag-graph.ts`, and `redact.ts`; `packages/mcp-server/src/docs-graph-feed-run.ts` wires it to `docsGraphFromEnv` and `lightragFromEnv`.

## Review notes

- Check backend filtering in pins and `latestVersionFor`, sorted dataset ordering, and the identity used as dataset id, since search keys caches and citations on them.
- Check state round-trips: retention slicing, malformed-row skipping, omission of empty `triggers`/`lag` members, and trigger `received_at` preservation on retries.
- Check `DatasetListCache` invalidation after creates and failed lists, and that stale generation fetches cannot repopulate the hold.
- Check freshness boundary conditions: full-store roll-past, commit-plus-hash matching, clamped ages, and `stored: false` handling in lag delivery.
- Check graph-feed ownership before deletes: `refeedSharers` runs before deleting shared plane documents, superseded ids survive failed deletes, and attempts increment only for unchanged content.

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
