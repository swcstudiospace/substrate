<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/5)","sourcesHash":"a6064ac461de99d2591f602222f900ab8b493c552760c95e71c241a4c45c6d35","sourceSha":"01af9b009d88a6bb0b94392123df669be000300a","sources":["packages/mcp-server/src/planes/databend-sources.ts","packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts"]} -->
# packages/mcp-server/src/planes (2/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the MCP server's external plane clients and source readers for Hindsight, the Databend warehouse, document retrieval, and Greptime-driven document refresh.

## Interface

- `packages/mcp-server/src/planes/hindsight.ts` exports `hindsightFromEnv`, `hindsightBankPrefixFromEnv`, `hindsightBanksFromEnv`, `bankForSurface`, `BANK_SURFACE_ALIASES`, `RELATION_BANK_SURFACE`, and HTTP operations `probeHealth`, `probeVersion`, `ensureBank`, `listBanks`, `bankStats`, `bankConfig`, `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, `patchDocumentTags`, `deleteBank`, consolidation and operation-retry helpers, plus `hindsightOp`. Operations take `HindsightConfig` and an injectable `FetchLike`.
- `packages/mcp-server/src/planes/databend.ts` exports `createDatabendClient`, returning `configured`, `query`, `probe`, `search`, `coverage`, and `snapshot`. It also exports `DATABEND_REASONS`, `WH_TABLES`, `WH_VIEWS`, `WAREHOUSE_HIT_KINDS`, SQL builders `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, `buildAndaRecallWorstSql`, `ledgerChainSql`, pagination helper `followDatabendPages`, `parseQueryRows`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, and `databendOp`.
- `packages/mcp-server/src/planes/databend-sources.ts` exports typed source readers for Postgres, the ledger, cache, Hindsight, journals, DLQ files, and the local health endpoint, plus pure mappers such as `readAllPages`, `cacheKeyClassOf`, `cacheSnapshotRowsFromKeys`, `andaSettlementFromPayload`, `andaRelationFromDocument`, `andaFormationDeadFromLine`, `andaSalienceFromLine`, `andaFormationQueueFromLine`, `andaFsmTransitionFromLine`, `andaFormationFromJournals`, `syncDlqFromLine`, `andaFsmSnapshotFromHealth`, and `bumpWarehouseGeneration`. Within the supplied sources, its Hindsight readers call `hindsightFromEnv`, `listBanks`, `bankStats`, `bankForSurface`, and `RELATION_BANK_SURFACE` from `packages/mcp-server/src/planes/hindsight.ts`.
- `packages/mcp-server/src/planes/doc-refresh.ts` exports `FILE_CHANGE_KINDS`, `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, and `DocRefresher`. `DocRefresher` receives an injected `IngestFn` and `DeadLetterStore`.
- `packages/mcp-server/src/planes/docs-wire.ts` exports only shared types `DocsChunk`, `RetrievalKnobs`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, `RetrievalOutcome`, and constant `DEFAULT_RETRIEVAL_KNOBS`.

## Contracts

- `packages/mcp-server/src/planes/databend-sources.ts` rejects non-integer or out-of-range limits outside 1..200,000 and negative or unsafe offsets before interpolation. Postgres reads use fixed SELECT strings, one Bun SQL connection, a computed deadline, and close the client in `finally`. `readAllPages` stops on a short page and deduplicates by the supplied key, keeping first occurrence and page order. Ledger, cache, Hindsight, journal, DLQ, and health readers return `null` for specified missing configuration, unreadable files, or failures where the code catches errors; Postgres and ledger HTTP readers otherwise throw. Ledger responses are capped at 128 MiB and use a 15-second abort signal.
- `packages/mcp-server/src/planes/databend.ts` returns `{ ok: false, reason }` with reasons restricted to `DATABEND_REASONS` when unconfigured, aborted, non-2xx, malformed, or thrown from fetch. `parseQueryRows` requires state `Succeeded`, nullish `error`, array `schema` and `data`, and non-empty string column names. `followDatabendPages` throws on cyclic, excessive, mismatched-query, non-query-API, incomplete, or over-limit pagination rather than returning accumulated rows. Search limits clamp to 1..50, unknown database identifiers fall back to `DEFAULT_DATABEND_DATABASE`, and empty search text returns no hits without sending.
- `packages/mcp-server/src/planes/hindsight.ts` returns `HindsightResult` for HTTP operations, classifying status and transport failures into `HindsightErrorKind`; `retainMemories` throws for an empty item list or missing `document_id`, and `recallBank` throws for an empty query. `ensureBank` caches only successful ensures by URL and bank; `forgetEnsuredBank` and `deleteBank` remove that entry. Recall keeps at most `MAX_RECALL_PER_BANK` hits after applying the optional `keep` filter.
- `packages/mcp-server/src/planes/doc-refresh.ts` maps only `file.edit` and `file-change` rows with a readable cursor and document/path. `pollAgentEvents` catches failures as `{ events: [], cursor: since, held: true }`; successful polls advance to the newest seen ingestion timestamp, or one below it when page-capped. `DebounceCoalescer.due` removes expired entries and preserves the first observed window start. `DocRefresher.refreshDoc` retries until `maxAttempts`, then records to the dead-letter store with reason `exhausted` and returns `dead-lettered`.

## Connections

- `packages/mcp-server/src/planes/databend-sources.ts` depends on Bun `SQL` and `RedisClient`, Node filesystem/path APIs, `../cache.ts`, `../redact.ts`, `../index-store.ts`, and `packages/mcp-server/src/planes/hindsight.ts`.
- `packages/mcp-server/src/planes/databend.ts` depends on `PlaneFetch` from `@​substrate/observability` and `DatabendConfig`/`DEFAULT_DATABEND_DATABASE` from `../config.ts`.
- `packages/mcp-server/src/planes/hindsight.ts` depends only on `../redact.ts` within the supplied sources, plus the injected fetch implementation.
- `packages/mcp-server/src/planes/doc-refresh.ts` depends on Node filesystem/crypto/path APIs, `../event.ts`, `../event-dead-letter.ts`, `../greptime.ts`, `../outbox-file.ts`, `../redact.ts`, `../sql-literal.ts`, and `../types.ts`.

## Review notes

- Check any new interpolated value in `packages/mcp-server/src/planes/databend-sources.ts` or `packages/mcp-server/src/planes/databend.ts` for validation, escaping, or fixed-set membership before it reaches SQL, a URL, or a header.
- Check changed mirrored SELECTs against `MIRROR_SOURCE_FROM` and `countSourceRows`, because count and read share that fragment.
- Check `resolveDatabendNextUri`, `followDatabendPages`, status classification, and abort handling together; pagination and timeout behaviour cross those functions.
- Check bank-name changes against `bankForSurface`, `BANK_SURFACE_ALIASES`, prefix filtering in `hindsightBanksFromEnv`, and the `ensuredBanks` cache key.
- Check cursor, debounce, retry, and dead-letter changes together in `packages/mcp-server/src/planes/doc-refresh.ts`, especially page-capped polls and restart behaviour.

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
