<!-- openwiki:v1 {"module":"packages/mcp-server/src/corpus (2/2)","sourcesHash":"a4e2bd9d4daf488efd44dbaf6e2d9fb0c4c8f0664e2a9495a5c46753113cc1ad","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/corpus/reconcile.ts","packages/mcp-server/src/corpus/reflect-service.ts","packages/mcp-server/src/corpus/reflect-store.ts","packages/mcp-server/src/corpus/reflect-testkit.ts","packages/mcp-server/src/corpus/root.ts","packages/mcp-server/src/corpus/service.ts","packages/mcp-server/src/corpus/slo.ts","packages/mcp-server/src/corpus/store.ts","packages/mcp-server/src/corpus/sync-event.ts","packages/mcp-server/src/corpus/telemetry.ts","packages/mcp-server/src/corpus/testkit.ts","packages/mcp-server/src/corpus/validate.ts"]} -->
# packages/mcp-server/src/corpus (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the corpus manifest, Merkle root, reconciliation, learning telemetry, and request handling behind the corpus and docs-feedback doors.

## Interface

* `packages/mcp-server/src/corpus/store.ts`: `CorpusStore`, `ManifestRow`, `bunCorpusStore(sql)`, and `toManifestRow(record)`; used by planning, ingest, reconcile, root, and service code.
* `packages/mcp-server/src/corpus/reconcile.ts`: `diffPlane(rows, plane, rowsComplete)`, `reconcileCorpus(deps, execute)`, `RECONCILE_MAX_ROWS`, and `PlaneSnapshot`/`PlaneDrift`/`ReconcileResult` types; called by `corpusReconcileReply` in `packages/mcp-server/src/corpus/service.ts`.
* `packages/mcp-server/src/corpus/root.ts`: `buildCorpusTree`, `corpusRoot`, `inclusionOf`, `repositoryTreeOf`, `repositoryRoot`, `grantRootOf`, `repositoryProof`, and `CorpusRootKeeper` with `peek`/`read`/`current`/`writeStarted`/`writeSettled`/`manifestChanged`.
* `packages/mcp-server/src/corpus/service.ts`: `corpusPlanReply`, `corpusIngestReply`, `corpusStatusReply`, `corpusReconcileReply`, `corpusRootReply`, `corpusProofReply`, `corpusAnchorReply`, and `refusal`; `CorpusServiceDeps` carries store, plane, settings, root keeper, anchor ports, and optional repo scope.
* `packages/mcp-server/src/corpus/reflect-service.ts`: `parseFeedbackRequest`, `docsFeedbackReply`, `parseReflectRequest`, `corpusReflectReply`, `gapsLimitOf`, `corpusGapsReply`, and `digestSessionOf`.
* `packages/mcp-server/src/corpus/reflect-store.ts`: `ReflectStore`, `bunReflectStore(sql)`, `FEEDBACK_VERDICTS`, `isFeedbackVerdict`, `isGap`, and `shadowOf`.
* `packages/mcp-server/src/corpus/validate.ts`: `isRecord`, `parseEntry`, `parseScope`, `parsePlanRequest`, `parseIngestRequest`, `parseReconcileRequest`, and `parseNeardupRequest`, returning `Parsed<​T>` with closed `RequestRefusal` reasons.
* `packages/mcp-server/src/corpus/telemetry.ts`: `normalizeQuery`, `queryHash`, `queryTextOf`, `returnedOf`, `retrievalRowOf`, `RetrievalRecorder`, and `sweepExpiredRetrievals`.
* `packages/mcp-server/src/corpus/slo.ts`: `CorpusSloState` with `setLastChangeFrom`, `recordIngest`, `recordGolden`, and `readings`. `packages/mcp-server/src/corpus/sync-event.ts`: `syncLagSeconds(payload)`.
* `packages/mcp-server/src/corpus/testkit.ts` and `packages/mcp-server/src/corpus/reflect-testkit.ts`: `FakeStore`, `FakePlane`, `FakeReflectStore`, `makeDocument`, `makeRow`, and `sha256Hex` for tests.

## Contracts

* `packages/mcp-server/src/corpus/validate.ts` refuses a whole plan, ingest, reconcile, or neardup request on the first invalid field it checks, including protocol, counts, repo, path, kind, tier, sha256, bytes, source, commit, body, and duplicate `(repo, path)` keys. An invalid `supersededBy` marker is dropped instead.
* `packages/mcp-server/src/corpus/store.ts` `bunCorpusStore` upserts rows as `active`, updates only active matching rows in `refreshMetadata`, `markTombstoned`, `markProvenance`, and `markYield`, and returns `false` when no such row changed. `activeRows` and `activeLeaves` fetch `limit + 1` rows and set `truncated` when more exist or a row fails `toManifestRow`.
* `packages/mcp-server/src/corpus/reconcile.ts` only reports `missing` when the plane listing is not truncated, confirms each candidate with `lookupDocument`, and caps reported items at `RECONCILE_MAX_ITEMS` and lookups at 8,000 ms under `withCorpusLock`. Repair re-reads each missing row and requires same active state, `documentId`, and `sha256` before `markTombstoned`; orphan deletion rechecks `activeReferences` and counts only ids returned in `deleteDocuments`' `deleted` list. Store or listing failure returns `corpus.index-unavailable` or `corpus.plane-unreachable`.
* `packages/mcp-server/src/corpus/service.ts` runs `corpusGate` before manifest or plane access, requires operator for ingest, and refuses reconcile and unscoped status/root cases when repo scoping cannot cover all repositories. Ingest and executed reconcile bracket work with `roots.writeStarted()`/`writeSettled(changed)`.
* `packages/mcp-server/src/corpus/root.ts` sorts leaves by `(repo, path)` then sha256, skips rows failing `leafRefusal`, and returns `too-large` above `MAX_CORPUS_LEAVES`. `CorpusRootKeeper` caches one snapshot per generation, shares in-flight reads, and swallows emit/read failures in its root-event loop.
* `packages/mcp-server/src/corpus/reflect-service.ts` gates before parsing, returns 404 `unknown-document` for non-active feedback targets, and reports individual digest refusals without stopping other digests. Retains run at concurrency 4 within an 8,000 ms deadline; digests without a matching manifest revision get `manifest-unavailable` and are not retained.
* `packages/mcp-server/src/corpus/telemetry.ts` `RetrievalRecorder.record` returns immediately, drops when no store or `inFlight` reaches the cap, races writes against a 2,000 ms budget, and counts written, failed, timed-out, and dropped outcomes.

## Connections

Code imports protocol constants and validators from `@​substrate/corpus`, Merkle functions from `@​substrate/ledger`, plane types from `../planes/lightrag-bulk.ts`, locking and ingest from `./ingest.ts`, planning from `./plan.ts`, anchoring from `./anchor.ts`, and redaction from `../redact.ts`. Bun SQL adapters query `corpus_documents`, `corpus_retrievals`, and `corpus_feedback`.

## Review notes

Check bound changes against both the SQL `limit + 1` reads and the `truncated` propagation in reconcile, root, status, and gaps. Check any new write path for repo-scope checks, gate ordering, and `CorpusRootKeeper` bracketing. Check reconcile changes for the lookup-confirmation step and the recheck before tombstoning or deleting. Check reflect changes for per-digest isolation, revision-keyed retain sessions, and budget handling after the deadline.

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
