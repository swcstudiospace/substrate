<!-- openwiki:v1 {"module":"packages/mcp-server/src/corpus (2/2)","sourcesHash":"6931859e12fb88b71f1a804f48744b85461a152611ed0ff4a11ac966ccb86608","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/corpus/reconcile.ts","packages/mcp-server/src/corpus/reflect-service.ts","packages/mcp-server/src/corpus/reflect-store.ts","packages/mcp-server/src/corpus/reflect-testkit.ts","packages/mcp-server/src/corpus/root.ts","packages/mcp-server/src/corpus/service.ts","packages/mcp-server/src/corpus/slo.ts","packages/mcp-server/src/corpus/store.ts","packages/mcp-server/src/corpus/sync-event.ts","packages/mcp-server/src/corpus/telemetry.ts","packages/mcp-server/src/corpus/testkit.ts","packages/mcp-server/src/corpus/validate.ts"]} -->
# packages/mcp-server/src/corpus (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements corpus drift reconciliation, feedback and digest reflection, retrieval learning, Merkle roots, manifest persistence, request validation, and service replies for the corpus doors.

## Interface

`packages/mcp-server/src/corpus/reconcile.ts` exports `RECONCILE_MAX_ROWS`, `PlaneSnapshot`, `PlaneDrift`, `diffPlane`, `ReconcileDeps`, `ReconcileResult`, and `reconcileCorpus`. `packages/mcp-server/src/corpus/service.ts` calls `reconcileCorpus` from `corpusReconcileReply`, and also exports `CorpusServiceDeps`, `CorpusRefusalReason`, `refusal`, `corpusPlanReply`, `corpusIngestReply`, `corpusStatusReply`, `corpusRootReply`, `corpusProofReply`, `CorpusRepoProofResponse`, and `corpusAnchorReply`.

`packages/mcp-server/src/corpus/reflect-service.ts` exports `parseFeedbackRequest`, `docsFeedbackReply`, `parseReflectRequest`, `corpusReflectReply`, `digestSessionOf`, `gapsLimitOf`, `corpusGapsReply`, and retain and refusal types. `packages/mcp-server/src/corpus/reflect-store.ts` exports `FEEDBACK_VERDICTS`, `isFeedbackVerdict`, `isGap`, `shadowOf`, `bunReflectStore`, and the `ReflectStore` interface. `packages/mcp-server/src/corpus/reflect-testkit.ts` exports `FakeReflectStore`.

`packages/mcp-server/src/corpus/root.ts` exports `buildCorpusTree`, `corpusRoot`, `inclusionOf`, `repositoryTreeOf`, `repositoryRoot`, `grantRootOf`, `repositoryProof`, `systemRootClock`, and `CorpusRootKeeper`. `packages/mcp-server/src/corpus/store.ts` exports `CorpusStore`, `ManifestRow`, `toManifestRow`, `bunCorpusStore`, and `STATUS_MAX_REPOS`. `packages/mcp-server/src/corpus/validate.ts` exports `isRecord`, `parseEntry`, `parseScope`, `parsePlanRequest`, `parseIngestRequest`, `parseReconcileRequest`, and `parseNeardupRequest`. `packages/mcp-server/src/corpus/slo.ts` exports `CorpusSloState`; `packages/mcp-server/src/corpus/sync-event.ts` exports `syncLagSeconds`; `packages/mcp-server/src/corpus/telemetry.ts` exports `normalizeQuery`, `queryHash`, `queryTextOf`, `returnedOf`, `retrievalRowOf`, `RetrievalRecorder`, and `sweepExpiredRetrievals`. `packages/mcp-server/src/corpus/testkit.ts` exports `FakeStore` and `FakePlane`.

## Contracts

`diffPlane` in `packages/mcp-server/src/corpus/reconcile.ts` adds a row to `missing` only when `plane.truncated` is false and its `documentId` is absent from document ids plus `otherDocumentIds`; it computes `orphans` only when `rowsComplete` is true, filters to `CORPUS_NAME_PREFIX`, excludes ids and names owned by rows, de-duplicates ids, and sorts by name. `reconcileCorpus` confirms each missing row by `lookupDocument`, counts only `"absent"` as gone, caps lookups by `RECONCILE_MAX_ITEMS` and `RECONCILE_LOOKUP_BUDGET_MS`, and sets `truncated` for listing truncation, incomplete rows, overflow, lookup failure, or unperformed lookups. On execute, `requeue` re-reads each row and requires `state === "active"` with unchanged `documentId` and `sha256` before `markTombstoned`; `deleteOrphans` re-checks `activeReferences` and counts only ids returned in `deleteDocuments`' `deleted` that were requested. Store and plane failures map to `corpus.index-unavailable` or `corpus.plane-unreachable`; a failed `manifestVersion` read yields `0`.

In `packages/mcp-server/src/corpus/service.ts`, `gateOf` runs before parsing or store and plane access, `repoRefusalOf` checks each named repo, and `allReposRefusal` blocks status and reconcile when repo scoping is enforced. Ingest and executed reconcile bracket work with `roots.writeStarted()` and `roots.writeSettled(changed)`.

`packages/mcp-server/src/corpus/validate.ts` refuses a whole request on the first invalid field, checks `CORPUS_PROTOCOL`, enforces array and count bounds, and rejects duplicate `(repo, path)` keys; an invalid `supersededBy` in `parseEntry` is dropped instead of refusing. `packages/mcp-server/src/corpus/reflect-service.ts` gates before parsing, refuses feedback for a missing or non-active row with `unknown-document`, judges each digest independently in `parseReflectRequest`, and retains only digests whose ingest status is `ingested`, `updated`, or `unchanged`.

`packages/mcp-server/src/corpus/root.ts` skips `tombstoned` rows in `buildCorpusTree`, skips rows where `leafRefusal` is non-null and records their repos, sorts by `compareEntries` then `sha256`, and returns `CORPUS_EMPTY_ROOT` for an empty ordered tree. `CorpusRootKeeper.read` returns `too-large` when `activeLeaves` reports truncation; `peek` returns null while writers are active or the generation differs; `emitOnce` decrements `owed` even on read failure and does not emit for count `0`.

`packages/mcp-server/src/corpus/store.ts` returns null from `toManifestRow` for non-string `repo`, `path`, or `sha256`, or values outside `isDocKind`, `isDocTier`, `isCorpusSource`, or the two states. `activeRows` fetches `limit + 1` rows and marks truncation for overflow or dropped rows. Mutations in `bunCorpusStore` update only `state = 'active'` rows where applicable and advance `manifest_seq` via `nextval`.

`packages/mcp-server/src/corpus/telemetry.ts` caps returned documents and rerank order, stores `queryText` as null when `redact` would change the query or kept prefix, drops rows when the store is null or `inFlight` reaches the pending cap, and counts written, failed, timed-out, and dropped outcomes. `packages/mcp-server/src/corpus/sync-event.ts` reads only `payload.lag_s` for `docs.sync`, rejects non-finite or negative values, and clamps to `SYNC_LAG_MAX_SECONDS`.

## Connections

`packages/mcp-server/src/corpus/reconcile.ts` depends on `@​substrate/corpus`, `../planes/lightrag-bulk.ts`, `withCorpusLock` from `./ingest.ts`, and `CorpusStore` from `./store.ts`. `packages/mcp-server/src/corpus/service.ts` depends on `./plan.ts`, `./ingest.ts`, `./reconcile.ts`, `./root.ts`, `./anchor.ts`, `./validate.ts`, `../repo-scope.ts`, and `../anchor-verify-deps.ts`. `packages/mcp-server/src/corpus/reflect-service.ts` depends on `./ingest.ts`, `./reflect-store.ts`, `./service.ts`, `./store.ts`, `./validate.ts`, and `../redact.ts`. `packages/mcp-server/src/corpus/root.ts` depends on `@​substrate/corpus`, `@​substrate/ledger`, and `./store.ts`. `packages/mcp-server/src/corpus/store.ts` and `packages/mcp-server/src/corpus/reflect-store.ts` use Bun `SQL`; `packages/mcp-server/src/corpus/telemetry.ts` uses `node:crypto`, `../docs-search.ts`, `../redact.ts`, and `./rank.ts`.

## Review notes

Check that any change to listing, paging, or row limits preserves the `truncated` logic in `packages/mcp-server/src/corpus/reconcile.ts` and never treats an unconfirmed lookup as absence. Verify mutations still re-check current state immediately before `markTombstoned`, `activeReferences`, `refreshMetadata`, `markProvenance`, and `markYield`. Check repo-scope and gate ordering in `packages/mcp-server/src/corpus/service.ts` before any manifest or plane read is added. Preserve the distinction between whole-request refusals in `packages/mcp-server/src/corpus/validate.ts` and per-digest refusals in `packages/mcp-server/src/corpus/reflect-service.ts`. When changing `packages/mcp-server/src/corpus/root.ts`, test generation, writer counts, owed events, and grant or repository filtering together. Compare `FakeReflectStore` in `packages/mcp-server/src/corpus/reflect-testkit.ts` and `FakeStore` and `FakePlane` in `packages/mcp-server/src/corpus/testkit.ts` against the Bun SQL behavior for truncation, feedback de-duplication, gaps, and shadow reports.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`
- `packages/mcp-server/src/cross-layer-reconcile.ts`
- `packages/mcp-server/src/fabric/consistency-live.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/loop-hotstate.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/remote-tei-faults.ts`
- `packages/mcp-server/src/reserved-actions.ts`
- `packages/mcp-server/src/server.ts`
- `packages/mcp-server/src/session-rollback.testkit.ts`

## Files

- `packages/mcp-server/src/corpus/reconcile.ts`
- `packages/mcp-server/src/corpus/reflect-service.ts`
- `packages/mcp-server/src/corpus/reflect-store.ts`
- `packages/mcp-server/src/corpus/reflect-testkit.ts`
- `packages/mcp-server/src/corpus/root.ts`
- `packages/mcp-server/src/corpus/service.ts`
- `packages/mcp-server/src/corpus/slo.ts`
- `packages/mcp-server/src/corpus/store.ts`
- `packages/mcp-server/src/corpus/sync-event.ts`
- `packages/mcp-server/src/corpus/telemetry.ts`
- `packages/mcp-server/src/corpus/testkit.ts`
- `packages/mcp-server/src/corpus/validate.ts`
