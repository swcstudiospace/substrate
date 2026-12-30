<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/5)","sourcesHash":"a9064ca0918c11fc229786c8989d998aee6738957dbff49b27c4d5026a944127","sourceSha":"6d5b3a72dc114a0d0b21fd3466e170eb0beb3c35","sources":["packages/mcp-server/src/planes/databend-sources.ts","packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts"]} -->
# packages/mcp-server/src/planes (2/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the MCP server's external plane clients and warehouse source readers for Databend, Hindsight, document refresh, and shared docs wire types.

### Interface

- `packages/mcp-server/src/planes/databend-sources.ts` exports `DatabendSourceValue`, `DatabendSourceRow`, `LedgerEnvRecord`, `MirrorSourceTable`, `CACHE_SNAPSHOT_MAX_KEYS`, `readAllPages`, Postgres readers (`readMemorySource`, `readGraphSource`, `readGraphEdgesSource`, `readGraphStepsSource`, `hasToolReceiptsSource`, `readToolReceiptsSource`, `hasSteeringAuditSource`, `readSteeringAuditSource`, `countSourceRows`), ledger readers (`readEventsSource`, `readAnchorsSource`, `readAndaDecisionsSource`, `readAndaRecallRunsSource`, `readAndaSettlementsSource`), and fail-soft readers and parsers for cache, Hindsight banks, relations, formation journals, DLQ files, and FSM snapshots, plus `bumpWarehouseGeneration`. Within the shown sources, its Hindsight reader calls `hindsightFromEnv`, `listBanks`, `bankStats`, `bankForSurface`, and `RELATION_BANK_SURFACE` from `packages/mcp-server/src/planes/hindsight.ts`.
- `packages/mcp-server/src/planes/databend.ts` exports `createDatabendClient`, `DatabendClient`, `DATABEND_REASONS`, `WH_TABLES`, `WH_VIEWS`, `WAREHOUSE_HIT_KINDS`, `ledgerChainSql`, `databendOp`, `followDatabendPages`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, `buildAndaRecallWorstSql`, and `parseQueryRows`. `createDatabendClient` dispatches to internal `queryWorker`, `probeWorker`, `searchWorker`, and `coverageWorker`.
- `packages/mcp-server/src/planes/doc-refresh.ts` exports `FILE_CHANGE_KINDS`, debounce and retry constants, `DocRefreshEvent`, `RefreshOutcome`, `PollResult`, `GreptimeQuery`, `IngestFn`, `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, and `DocRefresher`. `DocRefresher` is constructed with injected `ingest` and `deadLetter` dependencies.
- `packages/mcp-server/src/planes/docs-wire.ts` exports only types and `DEFAULT_RETRIEVAL_KNOBS`: `DocsChunk`, `RetrievalKnobs`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, and `RetrievalOutcome`.
- `packages/mcp-server/src/planes/hindsight.ts` exports `HindsightConfig`, `HindsightResult`, `hindsightOp`, `hindsightBankPrefixFromEnv`, `hindsightFromEnv`, `hindsightBanksFromEnv`, `BANK_SURFACE_ALIASES`, `bankForSurface`, `RELATION_BANK_SURFACE`, `probeHealth`, `probeVersion`, `ensureBank`, `clearEnsuredBanks`, `forgetEnsuredBank`, `listBanks`, `bankStats`, `recoverConsolidation`, `triggerConsolidation`, `listFailedOperationIds`, `retryOperation`, `bankConfig`, `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, `patchDocumentTags`, and `deleteBank`.

### Contracts

- `packages/mcp-server/src/planes/databend-sources.ts` rejects non-integer or out-of-range limits outside `1..200_000` and negative or unsafe offsets before Postgres and ledger reads; `readAllPages` stops on a short page and dedupes by the supplied key, first occurrence winning. Ledger readers return `null` when `GREPTIME_URL` is absent; cache, Hindsight-bank, relations, journal, DLQ, formation, and FSM-snapshot readers return `null` on missing configuration, unreadable input, non-OK responses, or malformed bodies, while Postgres and configured ledger query failures throw. `pgSelect` creates a Bun SQL client with `max: 1` and closes it in `finally`.
- `packages/mcp-server/src/planes/databend.ts` returns `{ ok: false, reason }` with reason in `DATABEND_REASONS` for unconfigured, aborted, HTTP, transport, breaker, and parse failures in `sendQuery`; `followDatabendPages` throws on cyclic, excessive, cross-query, incomplete, errored, or non-`Succeeded` terminal pages. `parseQueryRows` returns `null` unless state is `Succeeded`, error is absent, and schema and data are arrays.
- `packages/mcp-server/src/planes/doc-refresh.ts` makes `pollAgentEvents` return `held: true` with the input cursor when its query throws; `DebounceCoalescer.due` removes only entries whose first observed time is at least `windowMs` old; `DocRefresher.refreshDoc` retries until `maxAttempts`, then records to the injected dead-letter store and returns `dead-lettered`.
- `packages/mcp-server/src/planes/hindsight.ts` returns `HindsightResult` failures for transport, HTTP, and invalid JSON or shape cases in its internal `get` and `send`; `retainMemories` throws for an empty item list or any missing `document_id`, and `recallBank` throws for an empty query.

### Connections

- `packages/mcp-server/src/planes/databend-sources.ts` imports Bun `RedisClient` and `SQL`, Node filesystem and path functions, `WAREHOUSE_GEN_KEY` from `packages/mcp-server/src/cache.ts`, `redact` from `packages/mcp-server/src/redact.ts`, index-pool helpers from `packages/mcp-server/src/index-store.ts`, and Hindsight helpers from `packages/mcp-server/src/planes/hindsight.ts`.
- `packages/mcp-server/src/planes/databend.ts` imports `PlaneFetch` from `@​substrate/observability` and `DEFAULT_DATABEND_DATABASE` and `DatabendConfig` from `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/planes/doc-refresh.ts` imports Node filesystem and crypto functions, `canonicalJson` from `packages/mcp-server/src/event.ts`, `DeadLetterStore` from `packages/mcp-server/src/event-dead-letter.ts`, `outboxBackoffMs` from `packages/mcp-server/src/outbox-file.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SubstrateEvent` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/planes/hindsight.ts` imports only `redact` from `packages/mcp-server/src/redact.ts` and uses caller-injected `FetchLike` functions for HTTP.

### Review notes

- Check any changed SELECT in `packages/mcp-server/src/planes/databend-sources.ts` against `MIRROR_SOURCE_FROM`, `countSourceRows`, fixed column lists, limit and offset interpolation, and value flattening in `toSourceValue`.
- Check `packages/mcp-server/src/planes/databend.ts` changes for `next_uri` validation in `resolveDatabendNextUri`, query-id binding in `followDatabendPages`, string escaping in `escapeDatabendString` and `escapeLikeTerm`, database-name fallback in `databaseName`, and reason classification in `classifyThrown`.
- Check `packages/mcp-server/src/planes/hindsight.ts` changes for bank derivation through `bankForSurface`, prefix filtering in `hindsightBanksFromEnv`, `ensuredBanks` caching and invalidation, status classification, and response-shape narrowing.
- Check `packages/mcp-server/src/planes/doc-refresh.ts` changes for cursor advancement in `pollAgentEvents`, pending-cursor behaviour in `DebounceCoalescer`, attempt timeout and abort in `DocRefresher.attempt`, and dead-letter recording after the final attempt.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/anchor-divergence.ts`
- `packages/mcp-server/src/anchor-run.ts`
- `packages/mcp-server/src/anchor-verify-deps.ts`
- `packages/mcp-server/src/anchor.ts`
- `packages/mcp-server/src/anda-docs-producer.ts`
- `packages/mcp-server/src/anda-docs.ts`
- `packages/mcp-server/src/anda-write-journal.ts`
- `packages/mcp-server/src/canary-golden-ports.ts`
- `packages/mcp-server/src/canary-golden.ts`
- `packages/mcp-server/src/cdc-relay.ts`
- `packages/mcp-server/src/claude-mem-governance.ts`
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/consistency-run.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`

## Files

- `packages/mcp-server/src/planes/databend-sources.ts`
- `packages/mcp-server/src/planes/databend.ts`
- `packages/mcp-server/src/planes/doc-refresh.ts`
- `packages/mcp-server/src/planes/docs-wire.ts`
- `packages/mcp-server/src/planes/hindsight.ts`
