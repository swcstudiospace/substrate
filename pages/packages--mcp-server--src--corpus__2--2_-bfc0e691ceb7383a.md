<!-- openwiki:v1 {"module":"packages/mcp-server/src/corpus (2/2)","sourcesHash":"919b3aba1ac3a344b9857c25cc7196d6ce17f32edc49071aef79936906cf4037","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/corpus/reconcile.ts","packages/mcp-server/src/corpus/reflect-service.ts","packages/mcp-server/src/corpus/reflect-store.ts","packages/mcp-server/src/corpus/reflect-testkit.ts","packages/mcp-server/src/corpus/root.ts","packages/mcp-server/src/corpus/service.ts","packages/mcp-server/src/corpus/slo.ts","packages/mcp-server/src/corpus/store.ts","packages/mcp-server/src/corpus/sync-event.ts","packages/mcp-server/src/corpus/telemetry.ts","packages/mcp-server/src/corpus/testkit.ts","packages/mcp-server/src/corpus/validate.ts"]} -->
# packages/mcp-server/src/corpus (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the corpus manifest, Merkle-root, reconciliation, feedback, telemetry and request-validation logic behind the mcp-server corpus doors.

## Interface

`packages/mcp-server/src/corpus/store.ts` exports `CorpusStore`, `ManifestRow`, `bunCorpusStore`, `toManifestRow` and `STATUS_MAX_REPOS`. `packages/mcp-server/src/corpus/root.ts` exports `buildCorpusTree`, `corpusRoot`, `inclusionOf`, `repositoryTreeOf`, `repositoryRoot`, `grantRootOf`, `repositoryProof`, `CorpusRootKeeper`, `systemRootClock` and `MAX_CORPUS_LEAVES`. `packages/mcp-server/src/corpus/reconcile.ts` exports `diffPlane`, `reconcileCorpus`, `PlaneSnapshot`, `PlaneDrift` and `RECONCILE_MAX_ROWS`. `packages/mcp-server/src/corpus/service.ts` exports `refusal`, `corpusPlanReply`, `corpusIngestReply`, `corpusIngestRefusal`, `corpusStatusReply`, `corpusReconcileReply`, `corpusRootReply`, `corpusProofReply` and `corpusAnchorReply`; `packages/mcp-server/src/corpus/reflect-service.ts` exports `parseFeedbackRequest`, `docsFeedbackReply`, `parseReflectRequest`, `corpusReflectReply`, `digestSessionOf`, `gapsLimitOf` and `corpusGapsReply`. `packages/mcp-server/src/corpus/validate.ts` exports `isRecord`, `parseEntry`, `parseScope`, `parsePlanRequest`, `parseIngestRequest`, `parseReconcileRequest` and `parseNeardupRequest`. `packages/mcp-server/src/corpus/reflect-store.ts` exports `ReflectStore`, `bunReflectStore`, `FEEDBACK_VERDICTS`, `isFeedbackVerdict`, `isGap` and `shadowOf`. `packages/mcp-server/src/corpus/telemetry.ts` exports `normalizeQuery`, `queryHash`, `queryTextOf`, `returnedOf`, `retrievalRowOf`, `RetrievalRecorder` and `sweepExpiredRetrievals`; `packages/mcp-server/src/corpus/slo.ts` exports `CorpusSloState`; `packages/mcp-server/src/corpus/sync-event.ts` exports `syncLagSeconds`. `packages/mcp-server/src/corpus/testkit.ts` and `packages/mcp-server/src/corpus/reflect-testkit.ts` export `FakeStore`, `FakePlane`, `FakeReflectStore`, `makeDocument`, `makeRow` and helpers used by tests in the shown code. Within the shown files, `service.ts` calls the validate, plan, ingest, reconcile and root functions, `reflect-service.ts` calls `ingestCorpus` and `ReflectStore`, and `reconcile.ts` calls `withCorpusLock`, `CorpusStore` and `LightragBulkPlane`.

## Contracts

`service.ts` and `reflect-service.ts` run `gateOf` before parsing or reading, return closed `reason` values, and map gate, parse and store failures to 400, 401, 403, 404 or 503 replies. `validate.ts` refuses a whole request on the first invalid field, enforces per-request size counts, and rejects duplicate `(repo, path)` keys. `store.ts` represents removal as `state: "tombstoned"`, takes `nextval` for `manifest_seq` on writes, and `toManifestRow` drops rows whose `kind`, `tier`, `source` or `state` fall outside the checked lists. `reconcile.ts` only reports `missing` when the listing is not truncated, confirms absence by `lookupDocument`, only reports orphans when `rowsComplete` is true, and sets `truncated` when bounds, lookup failures or incomplete reads occur; `requeue` re-reads a row and requires matching state, `documentId` and `sha256`, and `deleteOrphans` re-checks `activeReferences` before deleting. `root.ts` sorts leaves, skips rows failing `leafRefusal` while counting them, returns `CORPUS_EMPTY_ROOT` for an empty tree, and returns `too-large` when `activeLeaves` is truncated. `reflect-service.ts` judges each digest separately, returns `unknown-document` for non-active feedback targets, and caps retained digests by a shared time budget and concurrency limit. `telemetry.ts` drops a row when the store is null or the in-flight cap is reached and counts written, failed, timed-out and dropped outcomes.

## Connections

These files depend on `@​substrate/corpus` for protocol constants, validators and response types, `@​substrate/ledger` for `merkleRootHex` and `merkleProofHex`, `bun` `SQL` in the Postgres adapters, and sibling modules `ingest.ts`, `plan.ts`, `anchor.ts`, `names.ts`, `rank.ts`, `validate.ts`, `store.ts`, `planes/lightrag-bulk.ts`, `repo-scope.ts`, `redact.ts`, `config.ts` and `types.ts`, as imported in each file.

## Review notes

Check that any new door keeps gate checks before store or plane calls, that executed ingest, reflect and reconcile paths pair `roots.writeStarted()` with `roots.writeSettled(changed)`, and that parse bounds and duplicate checks cover both documents and tombstones. Check `truncated` propagation in reconcile and root reads, re-verification before tombstoning or deleting in `reconcile.ts`, and parity between `bunReflectStore` SQL and `FakeReflectStore`, noting the fake does not apply the active-document join used by `feedbackCounts`. Check revision handling in `digestSessionOf` and `revisionOf`, cache generation and writer counts in `CorpusRootKeeper`, and the caps in `RetrievalRecorder` and `sweepExpiredRetrievals` when limits or budgets change.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`
- `packages/mcp-server/src/cross-layer-reconcile.ts`
- `packages/mcp-server/src/dataplane/features/corpus/corpus.testkit.ts`
- `packages/mcp-server/src/dataplane/features/corpus/digest-gap.ts`
- `packages/mcp-server/src/dataplane/features/corpus/hooks.ts`
- `packages/mcp-server/src/dataplane/features/corpus/host.ts`
- `packages/mcp-server/src/dataplane/features/corpus/regression-root.ts`
- `packages/mcp-server/src/dataplane/server/corpus-host.ts`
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
