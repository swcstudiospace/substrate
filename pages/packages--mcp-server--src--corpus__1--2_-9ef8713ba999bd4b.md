<!-- openwiki:v1 {"module":"packages/mcp-server/src/corpus (1/2)","sourcesHash":"2136ba9c78d4d655f983d5bbd140d8bea6256c23dc8f6f465b0dcc6d9c7bab7d","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/corpus/anchor.ts","packages/mcp-server/src/corpus/authority-index.ts","packages/mcp-server/src/corpus/census.ts","packages/mcp-server/src/corpus/digest-retain.ts","packages/mcp-server/src/corpus/drift.ts","packages/mcp-server/src/corpus/extraction-audit-run.ts","packages/mcp-server/src/corpus/extraction-audit.ts","packages/mcp-server/src/corpus/index-plane.ts","packages/mcp-server/src/corpus/ingest.ts","packages/mcp-server/src/corpus/mutex.ts","packages/mcp-server/src/corpus/names.ts","packages/mcp-server/src/corpus/neardup.ts","packages/mcp-server/src/corpus/plan.ts","packages/mcp-server/src/corpus/rank.ts","packages/mcp-server/src/corpus/recall-suites-run.ts","packages/mcp-server/src/corpus/recall-suites.ts"]} -->
# packages/mcp-server/src/corpus (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements corpus ingestion, indexing, drift and provenance checks, authority re-ranking, anchor verification, and operator audit and recall runs under `packages/mcp-server/src/corpus`.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/corpus/anchor.ts`: `corpusAnchorStatus(ports, root, verify?)`, `ANCHOR_LOOKUP_MAX_PAGES`, `MAX_ANCHOR_CANDIDATES`, `AnchorVerifier`. No caller is shown in the given source.
- `packages/mcp-server/src/corpus/authority-index.ts`: `AuthorityIndex` (`lookup`, `invalidate`, `invalidateFeedback`), `snapshotOf`, `AUTHORITY_MAX_ROWS`, `VERSION_CHECK_MS`, `FEEDBACK_TTL_MS`, `LOOKUP_BUDGET_MS`, `Snapshot`, `AuthorityIndexDeps`.
- `packages/mcp-server/src/corpus/census.ts`: `runCorpusCensus`, `nodeCensusFileSystem`, `formatCensusSummary`, `CensusProject`, `CensusProjectCounts`, `CensusReport`, `CensusFileSystem`, `CENSUS_MAX_FILES_PER_PROJECT`, `CENSUS_MAX_BODY_BYTES`. It calls `ingestCorpus` against in-memory `ScratchStore` and `ScratchPlane`.
- `packages/mcp-server/src/corpus/digest-retain.ts`: `splitDigestRetain`, `deliveryOf`, `retainDigestOutcome`, `DigestRetainPart`, `DigestRetainDeps`, `RETAIN_LEG_WAIT_MS`, `DIGEST_RETAIN_TEXT_MAX`.
- `packages/mcp-server/src/corpus/drift.ts`: `detectDrift`, `fingerprintContent`, `checksumPrefix`, `isDriftReason`, `DRIFT_REASONS`, `DRIFT_FIELDS`, `CHECKSUM_PREFIX_LENGTH`, and the `Drift*` types. `packages/mcp-server/src/corpus/ingest.ts` calls `detectDrift`, `fingerprintContent`, and `checksumPrefix` via `projectionDriftFindings`.
- `packages/mcp-server/src/corpus/extraction-audit.ts`: `readYieldEvidence`, `classifyYield`, `probeQuestion`, `probeDocumentYield`, `auditExtractionYield`, `EXTRACTION_SENTINELS`, `YieldVerdict`, `YieldEvidence`, `YieldReason`, `ExtractionAuditSummary`. `packages/mcp-server/src/corpus/extraction-audit-run.ts` is a top-level CLI that calls `auditExtractionYield`.
- `packages/mcp-server/src/corpus/index-plane.ts`: `createDocIndexBulkPlane(index)`, returning a `LightragBulkPlane`.
- `packages/mcp-server/src/corpus/ingest.ts`: `ingestCorpus`, `withCorpusLock`, `corpusGate`, `parseProjectionHeader`, `canonicalProjectionBody`, `projectionDriftFindings`, `priorHeaderSeq`, `driftStatusOf`, `driftedFiles`, `driftedFilesFor`, `clearDriftGraph`, `chunkByLimits`, `REFUSAL_REASONS`, `GATE_REASONS`, `PROVENANCE_VERDICTS`, `PROVENANCE_REASONS`, `PROVENANCE_RETRY_ATTEMPTS`, `PROVENANCE_RETRY_DELAY_MS`, `DRIFT_GRAPH_MAX_FILES`, and related types. `packages/mcp-server/src/corpus/neardup.ts` calls `corpusGate`.
- `packages/mcp-server/src/corpus/mutex.ts`: `AsyncMutex.run`; `packages/mcp-server/src/corpus/ingest.ts` holds one module-level instance.
- `packages/mcp-server/src/corpus/names.ts`: `planeDocumentIdForName`, called inside `packages/mcp-server/src/corpus/ingest.ts`.
- `packages/mcp-server/src/corpus/neardup.ts`: `corpusNeardupReply(deps, raw, surface)`, `NeardupDeps`.
- `packages/mcp-server/src/corpus/plan.ts`: `planCorpus`, `planRepos`, `CorpusPlan`.
- `packages/mcp-server/src/corpus/rank.ts`: `reflectCitations`, `corpusKeyOf`, `staleByFeedback`, `RERANK_AUTHORITY_FLOOR`, `STALE_FEEDBACK_MIN`, `DocAuthority`, `AuthorityLookup`, `ShadowNote`, `ReflectedCitations`. `packages/mcp-server/src/corpus/authority-index.ts` imports `staleByFeedback` and `AuthorityLookup`.
- `packages/mcp-server/src/corpus/recall-suites.ts`: `RECALL_SUITES`, `scoreRecallContext`, `runRecallSuite`, and the `Recall*` types. `packages/mcp-server/src/corpus/recall-suites-run.ts` is a top-level CLI that calls `runRecallSuite`.

## Contracts (invariants and failure behaviour the code enforces)

- `corpusAnchorStatus` returns `unanchored` only when the paged read reaches the start of the root session with no matching event; a missing ledger, ledger error, page cap, non-advancing read, or unreadable rows produce `unverified` with a gap reason. At most five newest candidates are judged, newest first, and the first `anchored` verdict wins; otherwise the newest verdict is returned. A verifier result whose `evidence.event_hash` differs from the recomputed candidate hash, except for `mismatch`, is converted to `unverified`. `CheckpointVerifyError` with code `not-found` maps to `unanchored`, other codes to `unverified`; other throws map to `unverified`. Reason text is redacted and truncated to 300 characters.
- `AuthorityIndex.lookup` never rejects and returns `null` when no store is configured or no snapshot is held. Manifest snapshots are keyed by `manifestVersion()`, rechecked at most every 30,000 ms, and capped at 100,000 active rows; a truncated read sets `partial` and disables copy comparison in `detectSupersession`. Feedback is cached for 60,000 ms. Generation counters prevent a load that started before `invalidate` or `invalidateFeedback` from publishing; a clear during a load schedules exactly one follow-up. Failed manifest or feedback reads keep the prior state and set a retry time. A lookup waits at most 500 ms by default, then sets a no-wait window.
- `detectDrift` never throws for the shapes shown: bad ids give `malformed`, missing content gives `unreadable`, empty content gives `empty`, a future `observedAt` gives `future-dated`, and legacy cases return class `legacy` with no findings. Findings are ordered checksum before transition-seq, carry at most 12 checksum characters, and treat sequence advance or equality as non-drift.
- `parseProjectionHeader` never throws; failures return `legacy-unverified` with a closed reason. `projectionDriftFindings` returns no findings when both claim and sequence are absent.
- `ingestCorpus` runs under `ingestLock` and orders work as tombstones, then inserts, then superseded-document deletes. A document is refused before sending when `documentRefusal`, sha mismatch, or secret findings trigger. Plane failures settle documents as `failed` without recording them; manifest failures settle as `failed` with `manifest-unavailable`. `corpusGate` returns fixed status/reason pairs for unauthenticated, disabled, VM-guest, and backend-unavailable cases.
- `auditExtractionYield` throws when `activeRows` reports truncation. Probe failure is `unknown` and writes nothing; a `markYield` result of `false` also counts as `unknown`.
- `retainDigestOutcome` never throws; non-accepted, unverified, missing-leg, timed-out, and exception paths return `{ ok: false, reason }`. `splitDigestRetain` emits at most three parts and cuts text over 4,000 characters to 3,990 plus a trailer.
- `runCorpusCensus` counts unreadable, empty, and oversize files as `legacy`, caps each project at 20,000 files, and throws on disagreement between its tally, the drift graph, or the ingest note.
- In `planCorpus`, tombstone candidates must be active, non-`digest`, within `scope.coverage` for `(repo, source)`, at or below `scope.maxTier`, and unreported. Renames pair first within a repo, then only across `local/` repos.

## Connections (what it depends on)

- Shared corpus types and pure helpers from `@​substrate/corpus`, including `CORPUS_PROTOCOL`, `documentKey`, `detectSupersession`, `scoreDocument`, `corpusDocumentName`, and near-duplicate helpers.
- `packages/mcp-server/src/corpus/store.ts` types (`CorpusStore`, `ManifestRow`, `ActiveRows`), `packages/mcp-server/src/corpus/reflect-store.ts`, and `packages/mcp-server/src/corpus/validate.ts` (`isRecord`, `parseNeardupRequest`), named here only as imported interfaces and functions.
- Anchor and checkpoint verification via `../anchor-verify-deps.ts` (`verifyEventRef`, `LOOKUP_ROW_LIMIT`) and `../checkpoint-verify.ts`; event hashing via `../event.ts` and redaction via `../redact.ts`.
- Docs plane contracts via `../planes/lightrag-bulk.ts` and `../planes/lightrag.ts`; the document-index plane in `packages/mcp-server/src/corpus/index-plane.ts` uses `../docs-index/index.ts` and `../docs-index/ingest.ts`.
- Runtime configuration and stores in the CLI files via `../config.ts` and `../index-store.ts`; embeddings via `../embed.ts`; memory forwarding types via `../memory-retain.ts` and `../memory-policy.ts`.

## Review notes (what to check when it changes)

- Preserve the `unverified` versus `unanchored` distinction in `packages/mcp-server/src/corpus/anchor.ts`: any new early exit in `findRootEvents` must set a non-null gap unless the session start was reached, and pagination must still terminate on short pages, duplicate-only pages, and the page cap.
- Check generation, follow-up, and retry handling in `packages/mcp-server/src/corpus/authority-index.ts` for double loads, lost invalidations, or a lookup that waits past its budget after a timeout.
- Keep closed sets closed: `DRIFT_REASONS`, `DRIFT_FIELDS`, `GATE_REASONS`, `PROVENANCE_REASONS`, and sentinel handling in `packages/mcp-server/src/corpus/extraction-audit.ts`. Any addition changes caller-visible contracts.
- In `packages/mcp-server/src/corpus/ingest.ts`, verify phase ordering, reference counting before deletes, conflict resolution after all batches, and that drift graph and header-seq baselines only move after `recordIngested` and a successful `markProvenance`.
- Confirm redaction limits hold end to end: drift findings and census output carry counts, ids, and prefixes only, and `packages/mcp-server/src/corpus/neardup.ts` error paths return fixed strings or closed reasons.
- When changing scoring in `packages/mcp-server/src/corpus/rank.ts`, check that non-corpus citations keep position and object identity behaviour, corpus citations only move within their original slots, and `shadow` does not reorder the returned array.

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

- `packages/mcp-server/src/corpus/anchor.ts`
- `packages/mcp-server/src/corpus/authority-index.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/digest-retain.ts`
- `packages/mcp-server/src/corpus/drift.ts`
- `packages/mcp-server/src/corpus/extraction-audit-run.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/mutex.ts`
- `packages/mcp-server/src/corpus/names.ts`
- `packages/mcp-server/src/corpus/neardup.ts`
- `packages/mcp-server/src/corpus/plan.ts`
- `packages/mcp-server/src/corpus/rank.ts`
- `packages/mcp-server/src/corpus/recall-suites-run.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`
